// Cyndi desktop pet helper for the DSH "cyndi-desktop-pet" bundle.
//
// Renders a per-pixel-alpha, always-on-top, click-through-where-transparent
// pet window from baked PNG frame sequences, plus a notification-area icon
// whose context menu summons it. Compiled at runtime by start.ps1 with
// Add-Type; no other runtime dependency.
//
// Cyndi behavior includes base idle/thinking loops, one-shot overlays, DSH
// commands and sounds.

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Media;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;

namespace CyndiPet
{
    internal static class Native
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
            public POINT(int x, int y) { X = x; Y = y; }
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SIZE
        {
            public int CX;
            public int CY;
            public SIZE(int w, int h) { CX = w; CY = h; }
        }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        public struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern IntPtr CreateCompatibleDC(IntPtr hDC);

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern bool DeleteDC(IntPtr hDC);

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern bool DeleteObject(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        public struct BITMAPINFOHEADER
        {
            public uint biSize;
            public int biWidth;
            public int biHeight;
            public ushort biPlanes;
            public ushort biBitCount;
            public uint biCompression;
            public uint biSizeImage;
            public int biXPelsPerMeter;
            public int biYPelsPerMeter;
            public uint biClrUsed;
            public uint biClrImportant;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct BITMAPINFO
        {
            public BITMAPINFOHEADER bmiHeader;
            public uint bmiColors0;
        }

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFO bmi, uint usage,
            out IntPtr bits, IntPtr section, uint offset);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UpdateLayeredWindow(
            IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize,
            IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);

        /// <summary>Physical-pixel coordinates, so the pet lands where we say on scaled displays.</summary>
        public static void EnableDpiAwareness()
        {
            const int PER_MONITOR_AWARE_V2 = -4;
            try
            {
                if (SetProcessDpiAwarenessContext(new IntPtr(PER_MONITOR_AWARE_V2))) return;
            }
            catch { }
            try { SetProcessDPIAware(); }
            catch { }
        }

        public const int WS_EX_LAYERED = 0x00080000;
        public const int WS_EX_TOPMOST = 0x00000008;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int ULW_ALPHA = 0x00000002;
        public const byte AC_SRC_OVER = 0x00;
        public const byte AC_SRC_ALPHA = 0x01;
        public const int WM_NCHITTEST = 0x0084;
        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int HTTRANSPARENT = -1;
        public const int MA_NOACTIVATE = 3;
    }

    internal sealed class ClipSpec
    {
        public string Id = "";
        public string Label = "";
        public string Group = "";
        public int Fps = 10;
        public bool Loop;
        public bool Hold;
        public string[] Files = new string[0];

        public int FrameCount { get { return Files.Length; } }
    }

    internal sealed class PetConfig
    {
        public string RootDir = "";
        public int CanvasWidth = 270;
        public int CanvasHeight = 240;
        public int BubbleHeight = 96;
        public bool ShowOnStart = true;
        public string CharacterName = "";
        public string TrayTooltip = "";
        public string MenuShow = "Show me";
        public string MenuHide = "Hide";
        public string MenuQuit = "Quit";
        public string MenuActions = "Actions";
        public string MenuSound = "Sound";
        public bool SoundEnabled = true;
        public Dictionary<string, string> SoundFiles = new Dictionary<string, string>();
        public string BaseIdleId = "idle";
        public string BaseThinkingId = "thinking";
        public List<string> GreetLines = new List<string>();
        public List<string> ClickLines = new List<string>();
        public Dictionary<string, List<string>> Groups = new Dictionary<string, List<string>>();
        public Dictionary<string, ClipSpec> Clips = new Dictionary<string, ClipSpec>();
        public List<ClipSpec> ClipList = new List<ClipSpec>();

        public ClipSpec PickFirst(string group)
        {
            List<string> ids;
            if (!Groups.TryGetValue(group, out ids) || ids.Count == 0) return null;
            ClipSpec c;
            return Clips.TryGetValue(ids[0], out c) ? c : null;
        }

        public ClipSpec PickRandom(string group, Random rng)
        {
            List<string> ids;
            if (!Groups.TryGetValue(group, out ids) || ids.Count == 0) return null;
            string id = ids[rng.Next(ids.Count)];
            ClipSpec c;
            return Clips.TryGetValue(id, out c) ? c : null;
        }

        public bool HasGroup(string group)
        {
            List<string> ids;
            return Groups.TryGetValue(group, out ids) && ids.Count > 0;
        }

        public ClipSpec GetClip(string id)
        {
            ClipSpec clip;
            return id != null && Clips.TryGetValue(id, out clip) ? clip : null;
        }
    }

    internal static class ConfigReader
    {
        public static PetConfig Read(string jsonPath)
        {
            string json = File.ReadAllText(jsonPath, Encoding.UTF8);
            var ser = new JavaScriptSerializer();
            var root = ser.Deserialize<Dictionary<string, object>>(json);
            if (root == null) throw new InvalidDataException("pet.json is not a JSON object");

            var cfg = new PetConfig();
            cfg.RootDir = Path.GetDirectoryName(Path.GetFullPath(jsonPath));

            var canvas = Obj(Get(root, "canvas"));
            cfg.CanvasWidth = Int(Get(canvas, "width"), 270);
            cfg.CanvasHeight = Int(Get(canvas, "height"), 240);
            cfg.BubbleHeight = Int(Get(root, "bubbleHeight"), 96);
            if (cfg.BubbleHeight < 0) cfg.BubbleHeight = 0;
            cfg.ShowOnStart = Bool(Get(root, "showOnStart"), true);
            cfg.SoundEnabled = Bool(Get(root, "soundEnabled"), true);

            var sounds = Obj(Get(root, "sounds"));
            foreach (var kv in sounds) cfg.SoundFiles[kv.Key] = Str(kv.Value);

            var baseMap = Obj(Get(root, "base"));
            cfg.BaseIdleId = Str(Get(baseMap, "idle"));
            cfg.BaseThinkingId = Str(Get(baseMap, "thinking"));
            if (cfg.BaseIdleId.Length == 0) cfg.BaseIdleId = "idle";
            if (cfg.BaseThinkingId.Length == 0) cfg.BaseThinkingId = "thinking";

            var character = Obj(Get(root, "character"));
            cfg.CharacterName = Str(Get(character, "name"));

            var ui = Obj(Get(root, "ui"));
            cfg.TrayTooltip = Str(Get(ui, "trayTooltip"));
            cfg.MenuShow = Str(Get(ui, "menuShow"));
            cfg.MenuHide = Str(Get(ui, "menuHide"));
            cfg.MenuQuit = Str(Get(ui, "menuQuit"));
            cfg.MenuActions = Str(Get(ui, "menuActions"));
            cfg.MenuSound = Str(Get(ui, "menuSound"));
            if (cfg.TrayTooltip.Length == 0) cfg.TrayTooltip = cfg.CharacterName;
            if (cfg.TrayTooltip.Length > 63) cfg.TrayTooltip = cfg.TrayTooltip.Substring(0, 63);
            if (cfg.MenuShow.Length == 0) cfg.MenuShow = "Show me";
            if (cfg.MenuHide.Length == 0) cfg.MenuHide = "Hide";
            if (cfg.MenuQuit.Length == 0) cfg.MenuQuit = "Quit";
            if (cfg.MenuActions.Length == 0) cfg.MenuActions = "Actions";
            if (cfg.MenuSound.Length == 0) cfg.MenuSound = "Sound";

            var lines = Obj(Get(root, "lines"));
            cfg.GreetLines = StrList(Get(lines, "greet"));
            cfg.ClickLines = StrList(Get(lines, "click"));

            foreach (var entry in Arr(Get(root, "clips")))
            {
                var o = Obj(entry);
                var clip = new ClipSpec();
                clip.Id = Str(Get(o, "id"));
                if (clip.Id.Length == 0) continue;
                clip.Label = Str(Get(o, "label"));
                clip.Group = Str(Get(o, "group"));
                clip.Fps = Int(Get(o, "fps"), 10);
                if (clip.Fps <= 0) clip.Fps = 10;
                clip.Loop = Bool(Get(o, "loop"), false);
                clip.Hold = Bool(Get(o, "hold"), false);
                string dir = Str(Get(o, "dir"));
                string full = Path.Combine(cfg.RootDir, dir.Replace('/', Path.DirectorySeparatorChar));
                if (Directory.Exists(full))
                {
                    string[] files = Directory.GetFiles(full, "*.png");
                    Array.Sort(files, StringComparer.Ordinal);
                    clip.Files = files;
                }
                cfg.Clips[clip.Id] = clip;
                cfg.ClipList.Add(clip);
            }

            var groups = Obj(Get(root, "groups"));
            foreach (var kv in groups)
            {
                var ids = StrList(kv.Value);
                if (ids.Count > 0) cfg.Groups[kv.Key] = ids;
            }

            return cfg;
        }

        internal static Dictionary<string, object> Obj(object o)
        {
            var d = o as Dictionary<string, object>;
            return d ?? new Dictionary<string, object>();
        }

        internal static object Get(Dictionary<string, object> d, string key)
        {
            object v;
            return d != null && d.TryGetValue(key, out v) ? v : null;
        }

        internal static object[] Arr(object o)
        {
            // JavaScriptSerializer yields ArrayList for JSON arrays and object[] for
            // deserialized typed arrays; accept either.
            var list = o as System.Collections.IList;
            if (list == null) return new object[0];
            var result = new object[list.Count];
            list.CopyTo(result, 0);
            return result;
        }

        internal static string Str(object o)
        {
            return o == null ? "" : Convert.ToString(o, CultureInfo.InvariantCulture);
        }

        internal static int Int(object o, int def)
        {
            if (o == null) return def;
            try { return Convert.ToInt32(o, CultureInfo.InvariantCulture); }
            catch { return def; }
        }

        internal static bool Bool(object o, bool def)
        {
            if (o == null) return def;
            try { return Convert.ToBoolean(o, CultureInfo.InvariantCulture); }
            catch { return def; }
        }

        internal static List<string> StrList(object o)
        {
            var result = new List<string>();
            foreach (var item in Arr(o))
            {
                string s = Str(item);
                if (s.Length > 0) result.Add(s);
            }
            return result;
        }
    }

    /// <summary>Bounded cache of decoded straight-alpha frame bitmaps.</summary>
    internal sealed class FrameCache : IDisposable
    {
        private readonly Dictionary<string, Bitmap> map = new Dictionary<string, Bitmap>();
        private readonly LinkedList<string> lru = new LinkedList<string>();
        private readonly int capacity;

        public FrameCache(int capacity) { this.capacity = Math.Max(4, capacity); }

        public Bitmap Get(string path)
        {
            Bitmap bmp;
            if (map.TryGetValue(path, out bmp))
            {
                lru.Remove(path);
                lru.AddFirst(path);
                return bmp;
            }
            using (var src = new Bitmap(path))
            {
                var copy = new Bitmap(src.Width, src.Height, PixelFormat.Format32bppArgb);
                using (var g = Graphics.FromImage(copy))
                {
                    g.CompositingMode = CompositingMode.SourceCopy;
                    g.DrawImage(src, new Rectangle(0, 0, src.Width, src.Height),
                        0, 0, src.Width, src.Height, GraphicsUnit.Pixel);
                }
                bmp = copy;
            }
            map[path] = bmp;
            lru.AddFirst(path);
            while (lru.Count > capacity)
            {
                string victim = lru.Last.Value;
                lru.RemoveLast();
                Bitmap old;
                if (map.TryGetValue(victim, out old))
                {
                    map.Remove(victim);
                    old.Dispose();
                }
            }
            return bmp;
        }

        public void Dispose()
        {
            foreach (var bmp in map.Values) bmp.Dispose();
            map.Clear();
            lru.Clear();
        }
    }

    internal sealed class PetWindow : Form
    {
        private readonly PetConfig cfg;
        private readonly FrameCache cache;
        private readonly Bitmap canvas;
        private readonly Graphics canvasG;
        private readonly byte[] premulBuffer;
        private readonly byte[] alphaMask;
        private readonly System.Windows.Forms.Timer tick;
        private readonly Random rng = new Random();
        private readonly Font bubbleFont;
        private readonly Font bubbleEmojiFont;

        private ClipSpec current;
        private ClipSpec baseClip;
        private bool overlayActive;
        private int frameIndex;
        private double frameAccumulatorMs;
        private bool finished;
        private string bubbleText;
        private DateTime bubbleUntil = DateTime.MinValue;

        private bool dragging;
        private bool dragMoved;
        private Point dragStartCursor;
        private Point dragOffset;

        private bool falling;
        private double fallT;
        private int fallFromY;
        private int fallToY;

        private int lastPushedX = int.MinValue;
        private int lastPushedY = int.MinValue;
        private int lastPushedFrame = -1;
        private bool dirty = true;

        public event Action<ClipSpec> ClipFinished;
        public event Action RightClicked;

        public PetWindow(PetConfig cfg, FrameCache cache)
        {
            this.cfg = cfg;
            this.cache = cache;

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            MinimizeBox = false;
            MaximizeBox = false;
            Text = cfg.CharacterName;
            ClientSize = new Size(cfg.CanvasWidth, cfg.CanvasHeight + cfg.BubbleHeight);
            SetStyle(ControlStyles.Opaque | ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint, true);
            DoubleBuffered = false;
            Cursor = Cursors.Hand;

            canvas = new Bitmap(cfg.CanvasWidth, cfg.CanvasHeight + cfg.BubbleHeight, PixelFormat.Format32bppArgb);
            canvasG = Graphics.FromImage(canvas);
            canvasG.SmoothingMode = SmoothingMode.AntiAlias;
            canvasG.InterpolationMode = InterpolationMode.HighQualityBicubic;
            canvasG.PixelOffsetMode = PixelOffsetMode.HighQuality;
            canvasG.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            premulBuffer = new byte[canvas.Width * canvas.Height * 4];
            alphaMask = new byte[canvas.Width * canvas.Height];

            bubbleFont = CreateBubbleFont();
            bubbleEmojiFont = CreateBubbleEmojiFont();

            tick = new System.Windows.Forms.Timer();
            tick.Interval = 15;
            tick.Tick += OnTick;
        }

        private static Font CreateBubbleFont()
        {
            string[] families = { "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", "SimSun" };
            foreach (var family in families)
            {
                try
                {
                    var font = new Font(family, 13f, FontStyle.Regular, GraphicsUnit.Pixel);
                    if (font.Name == family) return font;
                    font.Dispose();
                }
                catch { }
            }
            return new Font(FontFamily.GenericSansSerif, 13f, FontStyle.Regular, GraphicsUnit.Pixel);
        }

        private static Font CreateBubbleEmojiFont()
        {
            foreach (var family in new[] { "Segoe UI Emoji", "Segoe UI Symbol" })
            {
                try
                {
                    var font = new Font(family, 13f, FontStyle.Regular, GraphicsUnit.Pixel);
                    if (font.Name == family) return font;
                    font.Dispose();
                }
                catch { }
            }
            return null;
        }

        private static bool ContainsEmoji(string text)
        {
            for (int i = 0; i < text.Length; i++)
            {
                int codePoint = text[i];
                if (char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]))
                {
                    codePoint = char.ConvertToUtf32(text, i);
                    i++;
                }
                if (codePoint >= 0x1F000 || (codePoint >= 0x2600 && codePoint <= 0x27BF)) return true;
            }
            return false;
        }

        private static string NextTextElement(string text, ref int index)
        {
            char first = text[index];
            if (char.IsHighSurrogate(first) && index + 1 < text.Length && char.IsLowSurrogate(text[index + 1]))
            {
                index += 2;
                return text.Substring(index - 2, 2);
            }
            index++;
            return first.ToString();
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_LAYERED | Native.WS_EX_TOPMOST |
                              Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override void OnPaintBackground(PaintEventArgs e) { }

        protected override void OnPaint(PaintEventArgs e) { }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_NCHITTEST)
            {
                long lp = m.LParam.ToInt64();
                var screen = new Point(unchecked((short)(lp & 0xFFFF)), unchecked((short)((lp >> 16) & 0xFFFF)));
                var client = PointToClient(screen);
                if (AlphaAt(client) < 8)
                {
                    m.Result = (IntPtr)Native.HTTRANSPARENT;
                    return;
                }
            }
            else if (m.Msg == Native.WM_MOUSEACTIVATE)
            {
                m.Result = (IntPtr)Native.MA_NOACTIVATE;
                return;
            }
            base.WndProc(ref m);
        }

        private int AlphaAt(Point p)
        {
            if (p.X < 0 || p.Y < 0 || p.X >= Width || p.Y >= Height) return 0;
            return alphaMask[p.Y * Width + p.X];
        }

        public void Start()
        {
            IntPtr handle = Handle; // create the native window before drawing into it
            if (handle == IntPtr.Zero) return;
            if (!tick.Enabled) tick.Start();
            PlaceAtHome();
            lastPushedFrame = -1;
            dirty = true;
            Push();
            if (!Visible) Show();
        }

        public void PlaceAtHome()
        {
            Rectangle work = Screen.PrimaryScreen.WorkingArea;
            int x = work.Right - Width - 24;
            int y = work.Bottom - Height - 4;
            Location = new Point(Math.Max(work.Left, x), Math.Max(work.Top, y));
        }

        public void PlayClip(ClipSpec clip, bool announce)
        {
            if (clip == null || clip.FrameCount == 0) return;
            current = clip;
            frameIndex = 0;
            frameAccumulatorMs = 0;
            finished = false;
            falling = false;
            dirty = true;
            if (announce) { }
        }

        public void PlayGroup(string group)
        {
            PlayClip(cfg.PickRandom(group, rng), false);
        }

        /// <summary>Sets the persistent state (idle or thinking) shown whenever no overlay is active.</summary>
        public void PlayBase(ClipSpec clip)
        {
            if (clip == null || clip.FrameCount == 0) return;
            baseClip = clip;
            if (!overlayActive) PlayClip(baseClip, false);
        }

        /// <summary>Plays a one-shot reaction over the persistent state, then returns to it.</summary>
        public void PlayOverlay(ClipSpec clip)
        {
            if (clip == null || clip.FrameCount == 0) return;
            overlayActive = true;
            PlayClip(clip, false);
        }

        private void ReturnToBase()
        {
            overlayActive = false;
            if (baseClip != null && baseClip.FrameCount > 0) PlayClip(baseClip, false);
        }

        public bool IsOverlayActive { get { return overlayActive; } }

        public void Say(string text, double seconds)
        {
            if (string.IsNullOrEmpty(text)) return;
            bubbleText = text;
            bubbleUntil = DateTime.UtcNow.AddSeconds(seconds);
            dirty = true;
            Push();
        }

        public void SayRandom(List<string> pool, double seconds)
        {
            if (pool == null || pool.Count == 0) return;
            Say(pool[rng.Next(pool.Count)], seconds);
        }

        public bool IsIdle
        {
            get
            {
                List<string> idleIds;
                return current != null && cfg.Groups.TryGetValue("idle", out idleIds) && idleIds.Contains(current.Id);
            }
        }

        private void OnTick(object sender, EventArgs e)
        {
            if (!Visible) return;

            if (falling)
            {
                fallT = Math.Min(1.0, fallT + 0.12);
                double eased = fallT * fallT;
                int y = (int)Math.Round(fallFromY + (fallToY - fallFromY) * eased);
                if (y != Top) { Top = y; dirty = true; }
                if (fallT >= 1.0) falling = false;
            }

            if (current != null && current.FrameCount > 0 && !finished)
            {
                double step = 1000.0 / current.Fps;
                frameAccumulatorMs += tick.Interval;
                while (frameAccumulatorMs >= step)
                {
                    frameAccumulatorMs -= step;
                    frameIndex++;
                    dirty = true;
                    if (frameIndex >= current.FrameCount)
                    {
                        if (current.Loop)
                        {
                            frameIndex = 0;
                        }
                        else if (current.Hold)
                        {
                            frameIndex = current.FrameCount - 1;
                            finished = true;
                        }
                        else
                        {
                            frameIndex = current.FrameCount - 1;
                            finished = true;
                            bool wasOverlay = overlayActive;
                            ClipSpec finishedClip = current;
                            if (wasOverlay) ReturnToBase();
                            var handler = ClipFinished;
                            if (handler != null) handler(finishedClip);
                            break;
                        }
                    }
                }
            }

            if (bubbleText != null && DateTime.UtcNow >= bubbleUntil)
            {
                bubbleText = null;
                dirty = true;
            }

            if (dirty || Left != lastPushedX || Top != lastPushedY || frameIndex != lastPushedFrame)
            {
                dirty = false;
                Push();
            }
        }

        public string LastPushStatus = "never";
        public string LastError = "";

        private void Compose()
        {
            canvasG.Clear(Color.Transparent);

            Bitmap art = null;
            if (current != null && current.FrameCount > 0)
            {
                int idx = Math.Max(0, Math.Min(current.FrameCount - 1, frameIndex));
                try { art = cache.Get(current.Files[idx]); }
                catch (Exception ex) { LastError = "frame:" + ex.Message; }
            }
            if (art != null)
            {
                canvasG.DrawImage(art,
                    new Rectangle(0, cfg.BubbleHeight, art.Width, art.Height),
                    0, 0, art.Width, art.Height, GraphicsUnit.Pixel);
            }
            if (bubbleText != null && DateTime.UtcNow < bubbleUntil)
            {
                DrawBubble(canvasG, bubbleText);
            }
        }

        /// <summary>Saves exactly what the window is composed from (diagnostics).</summary>
        public bool CaptureTo(string path)
        {
            Compose();
            canvas.Save(path, ImageFormat.Png);
            return true;
        }

        public string StatusText()
        {
            return string.Format(CultureInfo.InvariantCulture,
                "visible={0} base={1} overlay={2} clip={3} frame={4}/{5} fps={6} size={7}x{8} pos={9},{10} push={11} err={12} {13}",
                Visible, baseClip == null ? "-" : baseClip.Id, overlayActive,
                current == null ? "-" : current.Id, frameIndex,
                current == null ? 0 : current.FrameCount, current == null ? 0 : current.Fps,
                canvas.Width, canvas.Height, Left, Top, LastPushStatus, LastError, bubbleText == null ? "" : "bubble");
        }

        private void Push()
        {
            if (!IsHandleCreated || IsDisposed) return;

            Compose();

            Premultiply();

            IntPtr screenDc = Native.GetDC(IntPtr.Zero);
            IntPtr memDc = Native.CreateCompatibleDC(screenDc);
            IntPtr dib = IntPtr.Zero;
            IntPtr old = IntPtr.Zero;
            try
            {
                var bmi = new Native.BITMAPINFO();
                bmi.bmiHeader.biSize = (uint)System.Runtime.InteropServices.Marshal.SizeOf(typeof(Native.BITMAPINFOHEADER));
                bmi.bmiHeader.biWidth = canvas.Width;
                bmi.bmiHeader.biHeight = -canvas.Height; // top-down
                bmi.bmiHeader.biPlanes = 1;
                bmi.bmiHeader.biBitCount = 32;
                bmi.bmiHeader.biCompression = 0; // BI_RGB
                IntPtr bits;
                dib = Native.CreateDIBSection(screenDc, ref bmi, 0, out bits, IntPtr.Zero, 0);
                if (dib == IntPtr.Zero)
                {
                    LastPushStatus = "dib-failed";
                    LastError = "dib=" + Marshal.GetLastWin32Error();
                    return;
                }
                Marshal.Copy(premulBuffer, 0, bits, premulBuffer.Length);
                old = Native.SelectObject(memDc, dib);
                var size = new Native.SIZE(canvas.Width, canvas.Height);
                var src = new Native.POINT(0, 0);
                var dst = new Native.POINT(Left, Top);
                var blend = new Native.BLENDFUNCTION
                {
                    BlendOp = Native.AC_SRC_OVER,
                    BlendFlags = 0,
                    SourceConstantAlpha = 255,
                    AlphaFormat = Native.AC_SRC_ALPHA
                };
                bool ok = Native.UpdateLayeredWindow(Handle, screenDc, ref dst, ref size,
                    memDc, ref src, 0, ref blend, Native.ULW_ALPHA);
                int err = Marshal.GetLastWin32Error();
                LastPushStatus = ok ? "ok" : "failed";
                if (!ok) LastError = "ulw=" + err;
            }
            finally
            {
                if (old != IntPtr.Zero) Native.SelectObject(memDc, old);
                if (dib != IntPtr.Zero) Native.DeleteObject(dib);
                Native.DeleteDC(memDc);
                Native.ReleaseDC(IntPtr.Zero, screenDc);
            }

            lastPushedX = Left;
            lastPushedY = Top;
            lastPushedFrame = frameIndex;
        }

        /// <summary>Straight alpha canvas -> premultiplied BGRA buffer, plus the hit-test mask.</summary>
        private void Premultiply()
        {
            BitmapData data = canvas.LockBits(new Rectangle(0, 0, canvas.Width, canvas.Height),
                ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                int count = canvas.Width * canvas.Height;
                if (premulBuffer.Length != count * 4) throw new InvalidOperationException("buffer size mismatch");
                Marshal.Copy(data.Scan0, premulBuffer, 0, premulBuffer.Length);
                for (int i = 0, p = 0; i < count; i++, p += 4)
                {
                    int a = premulBuffer[p + 3];
                    alphaMask[i] = (byte)a;
                    premulBuffer[p] = (byte)(premulBuffer[p] * a / 255);
                    premulBuffer[p + 1] = (byte)(premulBuffer[p + 1] * a / 255);
                    premulBuffer[p + 2] = (byte)(premulBuffer[p + 2] * a / 255);
                }
            }
            finally
            {
                canvas.UnlockBits(data);
            }
        }

        private void DrawBubble(Graphics g, string text)
        {
            Font font = bubbleEmojiFont != null && ContainsEmoji(text) ? bubbleEmojiFont : bubbleFont;
            float pad = 9f;
            float maxTextWidth = cfg.CanvasWidth - 24f - pad * 2;
            List<string> lines = WrapText(g, text, font, maxTextWidth);
            float lineHeight = font.GetHeight(g) + 1f;
            float textHeight = lines.Count * lineHeight;
            float boxWidth = Math.Min(cfg.CanvasWidth - 16f, LongestLine(g, font, lines) + pad * 2 + 4f);
            float boxHeight = textHeight + pad * 2;
            float x = (cfg.CanvasWidth - boxWidth) / 2f;
            float y = cfg.BubbleHeight - boxHeight - 16f;
            if (y < 2f) y = 2f;

            var box = new RectangleF(x, y, boxWidth, boxHeight);
            Color fillColor = Color.FromArgb(246, 252, 253, 255);
            Color edgeColor = Color.FromArgb(150, 120, 150, 200);
            using (var path = RoundRect(box, 10f))
            {
                using (var fill = new SolidBrush(fillColor)) g.FillPath(fill, path);
                using (var edge = new Pen(edgeColor, 1.4f)) g.DrawPath(edge, path);
            }

            float cx = cfg.CanvasWidth / 2f;
            var tail = new[]
            {
                new PointF(cx - 8f, y + boxHeight - 1f),
                new PointF(cx + 8f, y + boxHeight - 1f),
                new PointF(cx, y + boxHeight + 9f)
            };
            using (var brush = new SolidBrush(fillColor)) g.FillPolygon(brush, tail);
            using (var pen = new Pen(edgeColor, 1.4f))
            {
                g.DrawLine(pen, tail[0], tail[2]);
                g.DrawLine(pen, tail[2], tail[1]);
            }

            using (var textBrush = new SolidBrush(Color.FromArgb(255, 30, 34, 46)))
            {
                for (int i = 0; i < lines.Count; i++)
                {
                    g.DrawString(lines[i], font, textBrush, x + pad, y + pad + i * lineHeight);
                }
            }
        }

        private static float LongestLine(Graphics g, Font font, List<string> lines)
        {
            float max = 0f;
            foreach (var line in lines)
            {
                float w = g.MeasureString(line, font).Width;
                if (w > max) max = w;
            }
            return max;
        }

        private List<string> WrapText(Graphics g, string text, Font font, float maxWidth)
        {
            var lines = new List<string>();
            if (string.IsNullOrEmpty(text)) return lines;
            var current = new StringBuilder();
            float width = 0f;
            for (int i = 0; i < text.Length;)
            {
                string element = NextTextElement(text, ref i);
                char ch = element[0];
                if (ch == '\n')
                {
                    lines.Add(current.ToString());
                    current.Length = 0;
                    width = 0f;
                    continue;
                }
                float charWidth = g.MeasureString(element, font).Width;
                // Chinese punctuation must not start a line.
                bool keepWithPrevious = element.Length == 1 && "。，、！？；：）」』】…—～".IndexOf(ch) >= 0;
                if (!keepWithPrevious && width + charWidth > maxWidth && current.Length > 0)
                {
                    lines.Add(current.ToString());
                    current.Length = 0;
                    width = 0f;
                }
                current.Append(element);
                width += charWidth;
            }
            if (current.Length > 0) lines.Add(current.ToString());
            return lines;
        }

        private static GraphicsPath RoundRect(RectangleF r, float radius)
        {
            var path = new GraphicsPath();
            float d = radius * 2;
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left)
            {
                dragging = true;
                dragMoved = false;
                dragStartCursor = Cursor.Position;
                dragOffset = new Point(Cursor.Position.X - Left, Cursor.Position.Y - Top);
                falling = false;
                if (cfg.HasGroup("drag")) PlayOverlay(cfg.PickFirst("drag"));
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!dragging) return;
            Point p = Cursor.Position;
            if (!dragMoved && Math.Abs(p.X - dragStartCursor.X) + Math.Abs(p.Y - dragStartCursor.Y) > 3)
            {
                dragMoved = true;
            }
            if (!dragMoved) return;
            var target = new Point(p.X - dragOffset.X, p.Y - dragOffset.Y);
            if (target != Location)
            {
                Location = target;
                dirty = true;
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button != MouseButtons.Left || !dragging) return;
            dragging = false;
            if (!dragMoved)
            {
                if (cfg.HasGroup("click")) PlayOverlay(cfg.PickRandom("click", rng));
                SayRandom(cfg.ClickLines, 2.6);
                return;
            }
            DropToFloor();
        }

        private void DropToFloor()
        {
            Rectangle work = Screen.FromControl(this).WorkingArea;
            int targetY = work.Bottom - Height - 4;
            int x = Math.Max(work.Left, Math.Min(Left, work.Right - Width));
            Left = x;
            if (Math.Abs(Top - targetY) <= 2)
            {
                Top = targetY;
                ReturnToBase();
                return;
            }
            fallFromY = Top;
            fallToY = targetY;
            fallT = 0;
            falling = true;
            ReturnToBase();
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            base.OnMouseClick(e);
            if (e.Button == MouseButtons.Right)
            {
                var handler = RightClicked;
                if (handler != null) handler();
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (tick != null) tick.Dispose();
                if (canvasG != null) canvasG.Dispose();
                if (canvas != null) canvas.Dispose();
                if (bubbleFont != null) bubbleFont.Dispose();
                if (bubbleEmojiFont != null) bubbleEmojiFont.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    /// <summary>Tray icon, context menu, named-pipe command surface, sound playback.</summary>
    internal sealed class TrayApp : ApplicationContext
    {
        public readonly string PipeName;

        private readonly PetConfig cfg;
        private readonly FrameCache cache;
        private readonly NotifyIcon tray;
        private readonly ContextMenuStrip menu;
        private readonly ToolStripMenuItem soundItem;
        private readonly Random rng = new Random();
        private readonly SynchronizationContext ui;
        private readonly System.Windows.Forms.Timer watchdog;
        private readonly int parentPid;
        private PetWindow window;
        private DateTime lastInteraction = DateTime.UtcNow;
        private string baseGroup = "idle";
        private ClipSpec baseClip;
        private SoundPlayer soundPlayer;
        private bool soundEnabled;
        private bool quitting;

        public TrayApp(PetConfig cfg, int parentPid, string pipeName)
        {
            this.cfg = cfg;
            this.parentPid = parentPid;
            this.PipeName = pipeName;
            ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
            cache = new FrameCache(64);
            soundEnabled = cfg.SoundEnabled;
            baseClip = cfg.GetClip(cfg.BaseIdleId);
            if (baseClip == null) baseClip = cfg.PickFirst("idle");

            menu = new ContextMenuStrip();
            menu.Items.Add(new ToolStripMenuItem(cfg.MenuShow, null, delegate { Summon(); }));
            var actions = new ToolStripMenuItem(cfg.MenuActions);
            foreach (ClipSpec clip in cfg.ClipList)
            {
                ClipSpec captured = clip;
                actions.DropDownItems.Add(new ToolStripMenuItem(captured.Label, null, delegate { DemoAction(captured.Id); }));
            }
            menu.Items.Add(actions);
            soundItem = new ToolStripMenuItem(cfg.MenuSound, null, delegate { ToggleSound(); });
            soundItem.Checked = soundEnabled;
            menu.Items.Add(soundItem);
            menu.Items.Add(new ToolStripMenuItem(cfg.MenuHide, null, delegate { HidePet(); }));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(new ToolStripMenuItem(cfg.MenuQuit, null, delegate { Quit(); }));

            tray = new NotifyIcon();
            tray.Text = cfg.TrayTooltip;
            tray.Icon = LoadIcon();
            tray.Visible = true;
            tray.ContextMenuStrip = menu;
            tray.MouseClick += delegate (object s, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) Summon();
            };

            if (parentPid > 0)
            {
                watchdog = new System.Windows.Forms.Timer();
                watchdog.Interval = 2000;
                watchdog.Tick += delegate { if (ParentGone()) Quit(); };
                watchdog.Start();
            }

            if (cfg.ShowOnStart) Summon();
            // Open the command pipe only after the window and greeting exist, so
            // a Host command cannot observe (or race with) a half-initialized pet.
            StartPipeServer();
        }

        /// <summary>True when the Harness Host that spawned us has exited, so the
        /// helper cannot outlive it and leave a stranded tray icon.</summary>
        private bool ParentGone()
        {
            try
            {
                using (var parent = System.Diagnostics.Process.GetProcessById(parentPid))
                {
                    return parent.HasExited;
                }
            }
            catch
            {
                return true;
            }
        }

        private Icon LoadIcon()
        {
            try
            {
                string path = Path.Combine(cfg.RootDir, "tray.ico");
                if (File.Exists(path)) return new Icon(path);
            }
            catch { }
            return SystemIcons.Application;
        }

        private PetWindow EnsureWindow()
        {
            if (window == null)
            {
                window = new PetWindow(cfg, cache);
                window.RightClicked += delegate { ShowMenu(); };
                window.PlayBase(baseClip);
            }
            return window;
        }

        private void Summon()
        {
            lastInteraction = DateTime.UtcNow;
            var w = EnsureWindow();
            if (!w.Visible) w.Start();
            w.TopMost = true;
            TriggerAction("greeting");
        }

        private void HidePet()
        {
            lastInteraction = DateTime.UtcNow;
            if (window != null && window.Visible) window.Hide();
        }

        private void SetBaseGroup(string group)
        {
            if (group != "thinking" && group != "idle") group = "idle";
            if (baseGroup == group) return;
            baseGroup = group;
            string id = group == "thinking" ? cfg.BaseThinkingId : cfg.BaseIdleId;
            ClipSpec clip = cfg.GetClip(id);
            if (clip == null) clip = cfg.PickFirst(group);
            baseClip = clip;
            var w = window;
            if (w != null && baseClip != null) w.PlayBase(baseClip);
        }

        private void TriggerAction(string id)
        {
            if (string.IsNullOrEmpty(id)) return;
            id = id.Trim();
            if (string.Equals(id, "quiet", StringComparison.OrdinalIgnoreCase)) id = "idle";
            if (id == "idle" || id == "thinking")
            {
                SetBaseGroup(id);
                return;
            }
            var w = EnsureWindow();
            ClipSpec clip;
            if (!cfg.Clips.TryGetValue(id, out clip)) return;
            if (id == "done") SetBaseGroup("idle");
            if (!w.Visible) return;
            w.PlayOverlay(clip);
            if (id == "greeting") w.SayRandom(cfg.GreetLines, 2.8);
            PlaySound(id);
        }

        private void DemoAction(string id)
        {
            lastInteraction = DateTime.UtcNow;
            var w = EnsureWindow();
            if (!w.Visible) w.Start();
            w.TopMost = true;
            TriggerAction(id);
        }

        private void ToggleSound()
        {
            soundEnabled = !soundEnabled;
            if (soundItem != null) soundItem.Checked = soundEnabled;
            if (!soundEnabled && soundPlayer != null)
            {
                try { soundPlayer.Stop(); } catch { }
            }
        }

        private void PlaySound(string id)
        {
            if (!soundEnabled) return;
            string relative;
            if (!cfg.SoundFiles.TryGetValue(id, out relative) || string.IsNullOrEmpty(relative)) return;
            try
            {
                string path = Path.Combine(cfg.RootDir, relative.Replace('/', Path.DirectorySeparatorChar));
                if (!File.Exists(path)) return;
                if (soundPlayer != null)
                {
                    try { soundPlayer.Stop(); } catch { }
                    try { soundPlayer.Dispose(); } catch { }
                    soundPlayer = null;
                }
                soundPlayer = new SoundPlayer(path);
                soundPlayer.Play();
            }
            catch { }
        }

        private void ShowMenu()
        {
            lastInteraction = DateTime.UtcNow;
            menu.Show(Cursor.Position);
        }

        private void StartPipeServer()
        {
            var thread = new Thread(PipeLoop);
            thread.IsBackground = true;
            thread.Name = "cyndi-pet-pipe";
            thread.Start();
        }

        private void PipeLoop()
        {
            while (!quitting)
            {
                try
                {
                    using (var server = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 1,
                        PipeTransmissionMode.Byte, PipeOptions.None))
                    {
                        server.WaitForConnection();
                        string command;
                        using (var reader = new StreamReader(server, new UTF8Encoding(false), false, 1024, true))
                        {
                            command = reader.ReadLine();
                        }
                        string reply = HandleCommand(command);
                        using (var writer = new StreamWriter(server, new UTF8Encoding(false), 1024, true))
                        {
                            writer.WriteLine(reply);
                            writer.Flush();
                        }
                    }
                }
                catch (Exception)
                {
                    if (quitting) return;
                    Thread.Sleep(400);
                }
            }
        }

        private string HandleCommand(string command)
        {
            if (string.IsNullOrEmpty(command)) return "error empty";
            string[] parts = command.Split(new[] { ' ' }, 2);
            string verb = parts[0].Trim().ToLowerInvariant();
            string argument = parts.Length > 1 ? parts[1] : "";

            switch (verb)
            {
                case "ping":
                    return "pong";
                case "status":
                {
                    var current = window;
                    return current == null ? "no-window" : current.StatusText();
                }
                case "capture":
                {
                    string path = argument;
                    var w = window;
                    if (w == null) return "error no-window";
                    if (path.Length == 0) return "error capture-needs-path";
                    string result = "ok capture";
                    // GDI+ objects belong to the UI thread; never touch them from the pipe thread.
                    ui.Send(delegate
                    {
                        try { w.CaptureTo(path); }
                        catch (Exception ex) { result = "error capture " + ex.Message; }
                    }, null);
                    return result;
                }
                case "show":
                    ui.Post(delegate { Summon(); }, null);
                    return "ok show";
                case "hide":
                    ui.Post(delegate { HidePet(); }, null);
                    return "ok hide";
                case "quit":
                    ui.Post(delegate { Quit(); }, null);
                    return "ok quit";
                case "say":
                    ui.Post(delegate
                    {
                        var w = EnsureWindow();
                        if (!w.Visible) w.Show();
                        w.Say(argument, 3.0);
                    }, null);
                    return "ok say";
                case "action":
                case "play":
                    ui.Post(delegate { TriggerAction(argument); }, null);
                    return "ok play " + argument;
                case "base":
                {
                    string group = argument.Trim().ToLowerInvariant();
                    if (group == "quiet") group = "idle";
                    if (group != "idle" && group != "thinking") return "error base";
                    ui.Post(delegate { SetBaseGroup(group); }, null);
                    return "ok base " + group;
                }
                case "done":
                    ui.Post(delegate { TriggerAction("done"); }, null);
                    return "ok done";
                case "greet":
                    ui.Post(delegate { TriggerAction("greeting"); }, null);
                    return "ok greet";
                default:
                    return "error unknown " + verb;
            }
        }

        public void WriteDiagnostics(string dir)
        {
            Directory.CreateDirectory(dir);
            var sb = new StringBuilder();
            sb.AppendLine("character=" + cfg.CharacterName);
            sb.AppendLine("root=" + cfg.RootDir);
            sb.AppendLine("canvas=" + cfg.CanvasWidth + "x" + cfg.CanvasHeight + " bubble=" + cfg.BubbleHeight);
            sb.AppendLine("clips=" + cfg.Clips.Count + " groups=" + cfg.Groups.Count);
            sb.AppendLine("window=" + (window == null ? "none" : window.StatusText()));
            if (window != null)
            {
                try
                {
                    window.CaptureTo(Path.Combine(dir, "canvas.png"));
                    sb.AppendLine("dump=canvas.png");
                }
                catch (Exception ex)
                {
                    sb.AppendLine("dump=failed " + ex.Message);
                }
            }
            File.WriteAllText(Path.Combine(dir, "diag.txt"), sb.ToString(), new UTF8Encoding(false));
        }

        public void QuitForDiagnostics()
        {
            Quit();
        }

        private void Quit()
        {
            if (quitting) return;
            quitting = true;
            if (soundPlayer != null)
            {
                try { soundPlayer.Stop(); } catch { }
                try { soundPlayer.Dispose(); } catch { }
                soundPlayer = null;
            }
            try { tray.Visible = false; } catch { }
            try { tray.Dispose(); } catch { }
            if (window != null)
            {
                try { window.Hide(); } catch { }
                try { window.Dispose(); } catch { }
                window = null;
            }
            try { cache.Dispose(); } catch { }
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (tray != null) tray.Dispose();
                if (menu != null) menu.Dispose();
                if (cache != null) cache.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    public static class PetApp
    {
        private const string DefaultPipeName = "dsh-cyndi-desktop-pet-v1";

        public static string Run(string petJsonPath)
        {
            return Run(petJsonPath, null, 0, DefaultPipeName);
        }

        public static string Run(string petJsonPath, string diagDir, int parentPid)
        {
            return Run(petJsonPath, diagDir, parentPid, DefaultPipeName);
        }

        /// <summary>
        /// Runs the pet. When diagDir is non-empty the helper writes diag.txt and
        /// canvas.png there and exits, which makes headless verification possible.
        /// </summary>
        public static string Run(string petJsonPath, string diagDir, int parentPid, string pipeName)
        {
            if (string.IsNullOrWhiteSpace(pipeName)) pipeName = DefaultPipeName;
            string mutexName = @"Local\" + pipeName;
            bool createdNew;
            using (var mutex = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    TryNotifyExisting(pipeName);
                    return "already-running";
                }
                Native.EnableDpiAwareness();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                PetConfig cfg = ConfigReader.Read(petJsonPath);
                using (var context = new TrayApp(cfg, parentPid, pipeName))
                {
                    if (!string.IsNullOrEmpty(diagDir))
                    {
                        var diagTimer = new System.Windows.Forms.Timer();
                        diagTimer.Interval = 3000;
                        diagTimer.Tick += delegate
                        {
                            diagTimer.Stop();
                            context.WriteDiagnostics(diagDir);
                            context.QuitForDiagnostics();
                        };
                        diagTimer.Start();
                    }
                    Application.Run(context);
                }
                GC.KeepAlive(mutex);
            }
            return "stopped";
        }

        private static void TryNotifyExisting(string pipeName)
        {
            try
            {
                using (var client = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut))
                {
                    client.Connect(1500);
                    using (var writer = new StreamWriter(client, new UTF8Encoding(false)) { AutoFlush = true })
                    using (var reader = new StreamReader(client, new UTF8Encoding(false)))
                    {
                        writer.WriteLine("show");
                        reader.ReadLine();
                    }
                }
            }
            catch { }
        }
    }
}
