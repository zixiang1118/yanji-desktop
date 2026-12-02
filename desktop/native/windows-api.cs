using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
public static class YanjiWindow {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
    delegate bool EnumCallback(IntPtr h,IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback,IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumCallback callback,IntPtr param);
    [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h,uint id,ref Guid iid,[MarshalAs(UnmanagedType.IUnknown)]out object result);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder b,int length);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder b,int length);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int mode);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint kind);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h,ref Point p);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool PostMessage(IntPtr h,uint message,IntPtr w,IntPtr l);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h,uint message,IntPtr w,string text,uint flags,uint timeout,out IntPtr result);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int kind,out int value,int length,out int returned);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access,bool inherit,int pid);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr process,ref uint length,StringBuilder id);
    public static bool IsUnelevated(int pid) {
        IntPtr proc=OpenProcess(0x1000,false,pid), token=IntPtr.Zero;
        if(proc==IntPtr.Zero)return false;
        try { if(!OpenProcessToken(proc,8,out token))return false;
            int value,returned;
            if(!GetTokenInformation(token,20,out value,4,out returned)||value!=0)return false;
            using(var target=new WindowsIdentity(token))
            using(var current=WindowsIdentity.GetCurrent())return current.User.Equals(target.User);
        } finally {if(token!=IntPtr.Zero)CloseHandle(token);CloseHandle(proc);}
    }
    static bool ProcessMatchesAppId(int pid,string appId) {
        IntPtr proc=OpenProcess(0x1000,false,pid);
        if(proc==IntPtr.Zero)return false;
        try {
            uint length=256;var id=new StringBuilder((int)length);
            return GetApplicationUserModelId(proc,ref length,id)==0&&appId.Equals(id.ToString(),StringComparison.OrdinalIgnoreCase);
        } finally {CloseHandle(proc);}
    }
    public static bool MatchesAppId(IntPtr h,string appId) {
        var checkedPids=new HashSet<int>();int rootPid=Pid(h);
        checkedPids.Add(rootPid);if(ProcessMatchesAppId(rootPid,appId))return true;
        bool found=false;
        EnumChildWindows(h,delegate(IntPtr child,IntPtr ignored){
            int childPid=Pid(child);found=checkedPids.Add(childPid)&&ProcessMatchesAppId(childPid,appId);return !found;
        },IntPtr.Zero);
        return found;
    }
    public static int Pid(IntPtr h) {uint p;GetWindowThreadProcessId(h,out p);return (int)p;}
    public static string Title(IntPtr h) {var b=new StringBuilder(512);GetWindowText(h,b,b.Capacity);return b.ToString();}
    public static string Class(IntPtr h) {var b=new StringBuilder(256);GetClassName(h,b,b.Capacity);return b.ToString();}
    public static object OfficeView(IntPtr top,string className) {
        object model=null;
        EnumChildWindows(top,delegate(IntPtr h,IntPtr ignored) {
            if(Class(h)!=className)return true;
            Guid automation=new Guid("00020400-0000-0000-C000-000000000046");
            return AccessibleObjectFromWindow(h,0xfffffff0,ref automation,out model)!=0 || model==null;
        },IntPtr.Zero);
        return model;
    }
    public static bool SetNoteText(IntPtr top,IntPtr child,string text) {
        if(child==IntPtr.Zero||GetAncestor(child,2)!=top||GetForegroundWindow()!=top||Pid(child)!=Pid(top))return false;
        string c=Class(child);if(!c.Equals("Edit",StringComparison.OrdinalIgnoreCase)&&!c.StartsWith("RichEdit",StringComparison.OrdinalIgnoreCase))return false;
        IntPtr result; return SendMessageTimeout(child,12,IntPtr.Zero,text,2,1500,out result)!=IntPtr.Zero;
    }
    public static IntPtr[] Windows() {
        var result=new List<IntPtr>();EnumWindows(delegate(IntPtr h,IntPtr p){if(IsWindowVisible(h))result.Add(h);return true;},IntPtr.Zero);return result.ToArray();
    }
    public static Rect Bounds(IntPtr h) {Rect r;if(!GetWindowRect(h,out r))throw new InvalidOperationException("No window bounds.");return r;}
    public static IntPtr At(int x,int y) {var p=new Point();p.X=x;p.Y=y;return WindowFromPoint(p);}
    public static string Screenshot(IntPtr h) {
        Rect r=Bounds(h);int w=r.Right-r.Left,n=r.Bottom-r.Top;
        if(w<=0||n<=0||(long)w*n>14000000)throw new InvalidOperationException("Unsupported window size.");
        using(var image=new Bitmap(w,n,PixelFormat.Format24bppRgb)) {
            using(var g=Graphics.FromImage(image)) {var dc=g.GetHdc();try {
                if(!PrintWindow(h,dc,2))throw new InvalidOperationException("This application cannot supply a window image.");
            } finally {g.ReleaseHdc(dc);}}
            using(var output=new MemoryStream()) {image.Save(output,ImageFormat.Png);
                if(output.Length>3*1024*1024)throw new InvalidOperationException("Window image is too large.");
                return Convert.ToBase64String(output.ToArray());}
        }
    }
    public static bool ClickButtonAt(IntPtr top,int x,int y) {
        var child=At(x,y);if(child==IntPtr.Zero||GetAncestor(child,2)!=top||GetForegroundWindow()!=top)return false;
        var p=new Point();p.X=x;p.Y=y;if(!ScreenToClient(child,ref p))return false;
        IntPtr xy=new IntPtr((p.Y<<16)|(p.X&65535));
        return PostMessage(child,0x201,new IntPtr(1),xy)&&PostMessage(child,0x202,IntPtr.Zero,xy);
    }
}
