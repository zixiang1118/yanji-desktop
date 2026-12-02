using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class YanjiDesktopInput {
    [StructLayout(LayoutKind.Sequential)]
    public struct Mouse { public int X, Y; public uint Data, Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)]
    public struct Key { public ushort Code, Scan; public uint Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)]
    public struct InputData {
        [FieldOffset(0)] public Mouse Mouse;
        [FieldOffset(0)] public Key Key;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct Input { public uint Type; public InputData Data; }

    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern bool GetUserObjectInformation(IntPtr handle,int index,StringBuilder name,uint size,out uint written);
    [DllImport("wtsapi32.dll")] static extern bool WTSQuerySessionInformation(IntPtr server,int session,int field,out IntPtr value,out int bytes);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr memory);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window,IntPtr dc);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc,int mode);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr dest,int x,int y,int width,int height,
        IntPtr source,int sx,int sy,int sw,int sh,uint rasterOperation);

    static string DesktopName(IntPtr handle) {
        var name = new StringBuilder(256);
        uint bytes;
        if(handle==IntPtr.Zero || !GetUserObjectInformation(handle,2,name,(uint)name.Capacity*2,out bytes))return "";
        return name.ToString();
    }

    public static void RequireInteractiveDesktop() {
        IntPtr state;
        int bytes;
        if(!WTSQuerySessionInformation(IntPtr.Zero,-1,8,out state,out bytes))
            throw new InvalidOperationException("Windows could not verify the active session.");
        try {
            if(bytes<4 || Marshal.ReadInt32(state)!=0)
                throw new InvalidOperationException("This Windows session is disconnected or inactive.");
        } finally {WTSFreeMemory(state);}
        // Never switch desktops. Refuse the lock screen, UAC and non-input desktops.
        IntPtr desktop=OpenInputDesktop(0,false,1);
        try {
            if(!String.Equals(DesktopName(desktop),"Default",StringComparison.OrdinalIgnoreCase) ||
               !String.Equals(DesktopName(GetThreadDesktop(GetCurrentThreadId())),"Default",StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The normal Windows input desktop is unavailable, locked or protected.");
        } finally {if(desktop!=IntPtr.Zero)CloseDesktop(desktop);}
    }

    public static void UsePhysicalPixels() {
        if(SetThreadDpiAwarenessContext(new IntPtr(-4))==IntPtr.Zero)
            throw new InvalidOperationException("Windows could not enable physical screen coordinates.");
    }

    public static Bitmap Capture(Rectangle bounds, Screen[] monitors, int longEdge) {
        double scale=Math.Min(1.0,(double)longEdge/Math.Max(bounds.Width,bounds.Height));
        int width=Math.Max(1,(int)Math.Round(bounds.Width*scale));
        int height=Math.Max(1,(int)Math.Round(bounds.Height*scale));
        var bitmap=new Bitmap(width,height,PixelFormat.Format24bppRgb);
        try {
            RequireInteractiveDesktop();
            using(var graphics=Graphics.FromImage(bitmap)) {
                graphics.Clear(Color.Black);
                IntPtr screen=GetDC(IntPtr.Zero);
                if(screen==IntPtr.Zero)throw new InvalidOperationException("Windows could not read the desktop.");
                try {
                    IntPtr dest=graphics.GetHdc();
                    try {
                        SetStretchBltMode(dest,4);
                        foreach(var monitor in monitors) {
                            Rectangle r=monitor.Bounds;
                            int x=(int)Math.Round((r.Left-bounds.Left)*(double)width/bounds.Width);
                            int y=(int)Math.Round((r.Top-bounds.Top)*(double)height/bounds.Height);
                            int right=(int)Math.Round((r.Right-bounds.Left)*(double)width/bounds.Width);
                            int bottom=(int)Math.Round((r.Bottom-bounds.Top)*(double)height/bounds.Height);
                            if(!StretchBlt(dest,x,y,right-x,bottom-y,screen,r.Left,r.Top,r.Width,r.Height,0x40CC0020))
                                throw new InvalidOperationException("Windows could not capture this monitor.");
                        }
                    } finally {graphics.ReleaseHdc(dest);}
                } finally {ReleaseDC(IntPtr.Zero,screen);}
            }
            RequireInteractiveDesktop();
            return bitmap;
        } catch {bitmap.Dispose();throw;}
    }

    public sealed class EncodedImage { public int Width,Height; public string Data; }
    public static EncodedImage Encode(Bitmap image) {
        for(int width=image.Width,height=image.Height;;width=Math.Max(1,width*3/4),height=Math.Max(1,height*3/4)) {
            using(var output=new MemoryStream()) {
                if(width==image.Width && height==image.Height)image.Save(output,ImageFormat.Png);
                else using(var reduced=new Bitmap(width,height,PixelFormat.Format24bppRgb)) {
                    using(var graphics=Graphics.FromImage(reduced)) {
                        graphics.InterpolationMode=InterpolationMode.HighQualityBicubic;
                        graphics.DrawImage(image,0,0,width,height);
                    }
                    reduced.Save(output,ImageFormat.Png);
                }
                if(output.Length<=3*1024*1024)return new EncodedImage {
                    Width=width,Height=height,Data=Convert.ToBase64String(output.ToArray())};
            }
        }
    }

    static Input MouseEvent(uint flags, int x=0, int y=0, int data=0) {
        return new Input {Data=new InputData {Mouse=new Mouse {Flags=flags,X=x,Y=y,Data=unchecked((uint)data)}}};
    }
    static Input KeyboardEvent(ushort code,ushort scan,uint flags) {
        return new Input {Type=1,Data=new InputData {Key=new Key {Code=code,Scan=scan,Flags=flags}}};
    }
    public static Input Move(Rectangle bounds,int x,int y) {
        if(!bounds.Contains(x,y))throw new ArgumentException("Point is outside the virtual desktop.");
        return MouseEvent(0xE001,
            (int)(((long)(x-bounds.Left)*65536+32768)/bounds.Width),
            (int)(((long)(y-bounds.Top)*65536+32768)/bounds.Height));
    }
    public static Input[] Click(Input move,string button,int count) {
        uint down=ButtonDown(button);
        if(count!=1 && count!=2)throw new ArgumentException("Invalid click count.");
        var events=new List<Input> {move};
        for(int i=0;i<count;i++){events.Add(MouseEvent(down));events.Add(MouseEvent(down<<1));}
        return events.ToArray();
    }
    static uint ButtonDown(string button) {
        switch(button) {
            case "left":return 2;
            case "right":return 8;
            case "middle":return 32;
            default:throw new ArgumentException("Invalid mouse button.");
        }
    }
    public static Input[] Drag(Rectangle bounds,int x,int y,int endX,int endY,string button) {
        uint down=ButtonDown(button);
        var events=new List<Input> {Move(bounds,x,y),MouseEvent(down)};
        int steps=Math.Max(1,Math.Min(48,Math.Max(Math.Abs(endX-x),Math.Abs(endY-y))/5));
        for(int i=1;i<=steps;i++)
            events.Add(Move(bounds,x+(int)((long)(endX-x)*i/steps),y+(int)((long)(endY-y)*i/steps)));
        events.Add(MouseEvent(down<<1));
        return events.ToArray();
    }
    public static Input[] Scroll(Input move,int steps) {
        if(steps==0 || steps < -100 || steps>100)throw new ArgumentException("Use 1 to 100 wheel steps in either direction.");
        return new Input[] {move,MouseEvent(0x0800,0,0,120*steps)};
    }
    public static Input[] TextEvents(string text) {
        if(String.IsNullOrEmpty(text) || text.Length>10000 || text.IndexOf('\0')>=0)
            throw new ArgumentException("Enter between 1 and 10000 characters.");
        var events=new List<Input>(2*text.Length);
        foreach(char c in text.Replace("\r\n","\r").Replace('\n','\r')) {
            events.Add(KeyboardEvent(0,c,4));events.Add(KeyboardEvent(0,c,6));
        }
        return events.ToArray();
    }
    static readonly Dictionary<string,Keys> aliases=new Dictionary<string,Keys>(StringComparer.OrdinalIgnoreCase) {
        {"Ctrl",Keys.ControlKey},{"Control",Keys.ControlKey},{"Alt",Keys.Menu},{"Shift",Keys.ShiftKey},
        {"Win",Keys.LWin},{"Windows",Keys.LWin},{"Esc",Keys.Escape},{"Del",Keys.Delete},{"Ins",Keys.Insert},
        {"PgUp",Keys.PageUp},{"PgDn",Keys.PageDown},{"Backspace",Keys.Back},{"PrintScreen",Keys.Snapshot},
        {"Plus",Keys.Oemplus},{"Minus",Keys.OemMinus}
    };
    static Keys ParseKey(string token) {
        Keys result;
        if(aliases.TryGetValue(token,out result))return result;
        if(token.Length==1 && token[0]>='0' && token[0]<='9')return (Keys)token[0];
        if(token.Length==0 || !Char.IsLetter(token[0]) || !Enum.TryParse<Keys>(token,true,out result) ||
           !Enum.IsDefined(typeof(Keys),result) || (int)result<=0 || (int)result>254)
            throw new ArgumentException("Unknown shortcut key: "+token);
        return result;
    }
    static bool Extended(Keys key) {
        switch(key) {
            case Keys.RMenu:case Keys.RControlKey:case Keys.Insert:case Keys.Delete:case Keys.Home:case Keys.End:
            case Keys.PageUp:case Keys.PageDown:case Keys.Left:case Keys.Up:case Keys.Right:case Keys.Down:
            case Keys.NumLock:case Keys.Divide:case Keys.Snapshot:case Keys.LWin:case Keys.RWin:case Keys.Apps:return true;
            default:return false;
        }
    }
    public static Input[] Shortcut(string keys) {
        if(String.IsNullOrWhiteSpace(keys) || keys.Length>100)throw new ArgumentException("Invalid shortcut.");
        string[] parts=keys.Split('+');
        if(parts.Length>8)throw new ArgumentException("Too many simultaneous keys.");
        var events=new List<Input>();
        var chord=new List<Keys>();
        foreach(string part in parts) {
            Keys key=ParseKey(part.Trim());
            if(chord.Contains(key))throw new ArgumentException("Duplicate shortcut key.");
            chord.Add(key);events.Add(KeyboardEvent((ushort)key,0,Extended(key)?1u:0u));
        }
        chord.Reverse();
        foreach(Keys key in chord)events.Add(KeyboardEvent((ushort)key,0,Extended(key)?3u:2u));
        return events.ToArray();
    }
    public static void Send(Input[] events) {
        RequireInteractiveDesktop();
        int size=Marshal.SizeOf(typeof(Input));
        uint accepted=SendInput((uint)events.Length,events,size);
        if(accepted==events.Length)return;
        // All generated keys and buttons have a matching up event in this batch.
        // If Windows accepted only a prefix, release only its remaining held inputs.
        var releases=new List<Input>();
        for(int i=0;i<accepted;i++) {
            Input item=events[i];
            if(item.Type==1) {
                if((item.Data.Key.Flags&2)==0) {
                    item.Data.Key.Flags|=2;releases.Add(item);
                } else if(releases.Count>0)releases.RemoveAt(releases.Count-1);
            } else {
                uint flags=item.Data.Mouse.Flags;
                if(flags==2 || flags==8 || flags==32)releases.Add(MouseEvent(flags<<1));
                if((flags==4 || flags==16 || flags==64) && releases.Count>0)releases.RemoveAt(releases.Count-1);
            }
        }
        if(releases.Count>0) {
            RequireInteractiveDesktop();
            releases.Reverse();
            SendInput((uint)releases.Count,releases.ToArray(),size);
        }
        throw new InvalidOperationException("Windows did not accept all input. Check the active window and its access level.");
    }
}
