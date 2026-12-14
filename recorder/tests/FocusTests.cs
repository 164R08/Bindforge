// Separate executable: exercise the production Capture state machine with a deterministic
// model of Win32 delivery. These substitutes are never linked into BindforgeRecorder.exe.
using System;
using System.Linq;

namespace Bindforge
{
    internal sealed class GameWindow
    {
        public IntPtr Handle {get; private set;}
        public bool Pin(IntPtr hwnd,string path) { Handle=hwnd; return hwnd==Native.Game && Native.Trusted; }
        public bool Current() { return Handle==Native.Game && Native.Front==Handle && Native.Alive; }
        public void Release() { Handle=IntPtr.Zero; }
    }
    internal static class Native
    {
        public const uint Foreground=3,DesktopSwitch=0x20,Marker=0x101;
        public static readonly IntPtr Game=new IntPtr(10), Window=new IntPtr(20), Foreign=new IntPtr(30);
        public static IntPtr Front;
        public static bool Alive,Trusted,Desktop,Released,Registered,Signal;
        public static uint Now;
        public static int Payloads,Child;
        public delegate void WinEvent(IntPtr hook,uint evt,IntPtr hwnd,int obj,int child,uint thread,uint time);
        static WinEvent listener;
        public static void Reset()
        {
            Front=Game; Alive=Trusted=Desktop=Released=Signal=true; Registered=false;
            Now=0; Child=Payloads=0; listener=null;
        }
        public static uint GetCurrentThreadId() {return 1;}
        public static bool OnInputDesktop() {return Desktop;}
        public static bool Neutral() {return Released;}
        public static bool ArmSignal() {return Signal;}
        public static bool Register(IntPtr hwnd) { Registered=hwnd!=IntPtr.Zero; return true; }
        public static bool WTSRegisterSessionNotification(IntPtr hwnd,uint flag) {return true;}
        public static bool WTSUnRegisterSessionNotification(IntPtr hwnd) {return true;}
        public static IntPtr GetForegroundWindow() {return Front;}
        public static IntPtr SetWinEventHook(uint first,uint last,IntPtr mod,WinEvent cb,uint pid,uint tid,uint flags)
        { listener=cb; return new IntPtr(100); }
        public static bool UnhookWinEvent(IntPtr hook) {listener=null; return true;}
        public static void NotifyWinEvent(uint evt,IntPtr hwnd,int obj,int child) {Child=child;}
        public static void Deliver(uint evt,IntPtr hwnd) {if(listener!=null) listener(new IntPtr(100),evt,hwnd,-4,Child,1,Now);}
        public static bool Fresh(uint stamp,uint opened,uint now) {return stamp>opened && now-stamp<=80;}
        public static bool Read(IntPtr raw,IntPtr data,out uint size)
        { Payloads++; System.Runtime.InteropServices.Marshal.WriteInt32(data,raw.ToInt32()); size=40; return true; }
        public static bool Decode(IntPtr data,uint size,Session s,long ms)
        {
            int n=System.Runtime.InteropServices.Marshal.ReadInt32(data);
            s.Button(new IntPtr(7),Math.Abs(n)==1 ? "key.10" : Math.Abs(n)==3 ? "key.3A" : "key.2C",n>0,ms); return true;
        }
    }
    internal static class FocusTests
    {
        static void Check(bool ok,string msg) { if(!ok) throw new Exception(msg); }
        static void Tick(Capture c,uint dt) {Native.Now+=dt; c.Tick();}
        static void Raw(Capture c,int code) {c.Raw(new IntPtr(code),++Native.Now);}
        static void Ready(Capture c)
        {
            Native.Front=Native.Game;
            Native.Signal=false;
            c.Arm(); Tick(c,50);
            Native.Signal=true;
            Tick(c,100); Tick(c,100);
            Check(c.State=="Armed" && Native.Registered,"register before opening input");
            for(int i=0;i<9;i++) c.DeviceChanged(true);
            int reads=Native.Payloads;
            Raw(c,2);
            Check(c.State=="Armed" && Native.Payloads==reads,"startup arrivals and queued input");
            Native.Signal=false;
            Tick(c,100); Tick(c,400); Tick(c,400);
            Check(c.State=="Recording" && Native.Registered,"neutral start");
            c.Raw(new IntPtr(2),Native.Now);
            Check(c.State=="Recording" && Native.Payloads==reads,"opening tick discarded");
        }
        static void Seal(Capture c) {Tick(c,300); Native.Deliver(Native.Marker,Native.Window);}
        static void RecorderToGame(Capture c,bool notifyBeforePoll)
        {
            Native.Front=Native.Window;
            Native.Signal=false;
            int reads=Native.Payloads;
            long confirmed=c.ConfirmedMs;
            c.Arm();
            Tick(c,100);
            Raw(c,2);
            Check(c.State=="Armed" && !Native.Registered && Native.Payloads==reads,
                "Start/Resume waits in the Recorder window");

            Native.Front=Native.Game;
            Native.Signal=true;
            if(notifyBeforePoll) Native.Deliver(Native.Foreground,Native.Game);
            Tick(c,100);
            if(!notifyBeforePoll) Native.Deliver(Native.Foreground,Native.Game);
            Raw(c,2);
            Check(c.State=="Armed" && !Native.Registered && Native.Payloads==reads &&
                c.ConfirmedMs==confirmed && c.ArmStep=="releaseShift","pre-held Shift requires release");
            Tick(c,100);
            Check(!Native.Registered,"pre-held Shift cannot activate recording");
            Native.Signal=false;
            Tick(c,100);
            Check(c.ArmStep=="pressShift","new Shift required");

            Native.Signal=true;
            Native.Released=false;
            Tick(c,100);
            Tick(c,100);
            Raw(c,2);
            Check(c.State=="Armed" && Native.Registered && Native.Payloads==reads,
                "held Shift and queued input remain outside recording");
            Native.Signal=false;
            Native.Released=true;
            Tick(c,100); Tick(c,400);
            Native.Released=false; Tick(c,100);
            Check(c.ArmStep=="releaseAll","button resets the neutral interval");
            Native.Released=true; Tick(c,100); Tick(c,400); Tick(c,400);
            Check(c.State=="Recording","neutral interval opens recording");
            Raw(c,1); Raw(c,-1); Seal(c);
            Check(c.ConfirmedMs>confirmed,"game input confirmed");

            Native.Front=Native.Window;
            Native.Deliver(Native.Foreground,Native.Window);
            Raw(c,2);
            Check(c.State=="Paused" && c.PauseCode=="FOREGROUND_CHANGED" &&
                !Native.Registered && Native.Payloads==reads+2,"actual focus loss closes recording");
        }
        static void InitialForeground()
        {
            Native.Reset();
            using(var c=new Capture(Native.Window,"selected dota2.exe",()=>Native.Now))
            {
                RecorderToGame(c,true);  // Start: notification before the polling tick.
                RecorderToGame(c,false); // Resume: notification after window verification.
                var result=c.Finish();
                Check(result.activeMs>0 && result.keys.Length==1 &&
                    result.keys[0].physicalId=="key.10" && result.keys[0].downs==2 &&
                    result.keys[0].completedHolds==2,"only the two confirmed game presses persisted");
            }

            Native.Reset();
            using(var c=new Capture(Native.Window,"selected dota2.exe",()=>Native.Now))
            {
                Native.Signal=false;
                Native.Front=Native.Window;
                c.Arm(); Tick(c,100);
                Native.Front=Native.Game;
                Tick(c,100);
                Native.Front=Native.Foreign;
                Native.Deliver(Native.Foreground,Native.Foreign);
                Raw(c,2);
                Check(c.State=="Paused" && c.PauseCode=="FOREGROUND_CHANGED" &&
                    c.ConfirmedMs==0 && Native.Payloads==0,"verified game focus lost before Shift");
            }
        }
        static void Scenario(int mode)
        {
            Native.Reset();
            using(var c=new Capture(Native.Window,"selected dota2.exe",()=>Native.Now))
            {
                Ready(c);
                Raw(c,1); Raw(c,-1); Seal(c);
                if(mode==0) {Native.Front=Native.Foreign; Raw(c,2); Check(Native.Payloads==2,"read outside game");}
                if(mode==1)
                {
                    // Queue an outside sentinel, return to the same HWND before dispatch,
                    // then deliver ordered focus notifications before the marker acknowledgement.
                    Raw(c,2); Tick(c,300); Native.Deliver(Native.Foreground,Native.Foreign);
                    Native.Deliver(Native.Foreground,Native.Game); Native.Deliver(Native.Marker,Native.Window);
                }
                if(mode==2) {Tick(c,300); Native.Now+=410; Native.Deliver(Native.Marker,Native.Window);}
                if(mode==3) {Native.Now+=90; c.Raw(new IntPtr(2),Native.Now-89);}
                if(mode==4) {Native.Alive=false; Raw(c,2); Native.Alive=true;}
                if(mode==5) {Native.Desktop=false; Tick(c,10); Native.Desktop=true;}
                if(mode==6) {Tick(c,501);}
                if(mode==7) {c.Pause("paused");}
                Check(c.State=="Paused" && !Native.Registered,"manual resume required");
                int reads=Native.Payloads;
                for(int i=0;i<20;i++) Raw(c,2);
                Check(Native.Payloads==reads,"paused payload");
                Ready(c); Raw(c,1); Raw(c,-1); Seal(c);
                var s=c.Finish();
                Check(s.keys.Length==1 && s.keys[0].physicalId=="key.10" && s.keys[0].downs==2,"sentinel persisted");
                Check(s.quality.status=="partial" && !Native.Registered,"partial final");
            }
        }
        static void ActivationTimeouts()
        {
            Native.Reset();
            using(var c=new Capture(Native.Window,"selected dota2.exe",()=>Native.Now))
            {
                Native.Front=Native.Window;
                c.Arm();
                for(int i=0;i<40;i++) Tick(c,400);
                Check(c.PauseCode=="NO_GAME_FOREGROUND","missing game timeout");
                Native.Front=Native.Game;
                Native.Signal=false;
                c.Arm(); Tick(c,100);
                Native.Signal=true; Native.Released=false;
                Tick(c,100);
                for(int i=0;i<40;i++) Tick(c,400);
                Check(c.State=="Paused" && c.PauseCode=="NEUTRAL_TIMEOUT" &&
                    c.ConfirmedMs==0 && Native.Payloads==0,"neutral timeout after positive signal");
            }
        }
        static int Main()
        {
            Native.Reset();
            using(var c=new Capture(Native.Window,"selected dota2.exe",()=>Native.Now,"key.3A"))
            {
                Ready(c); Raw(c,3); Seal(c);
                Raw(c,1); Native.Front=Native.Foreign; Native.Deliver(Native.Foreground,Native.Foreign);
                Check(c.State=="Paused" && !Native.Registered,"loss during modifier");
                Ready(c); Raw(c,1); Raw(c,-1);
                Raw(c,3); Raw(c,1); Raw(c,-1); Raw(c,-3); Seal(c);
                var result=c.Finish();
                Check(result.altModifierPhysicalId=="key.3A" && result.keys.Single(k=>k.physicalId=="key.3A").interruptedHolds==1
                    && result.keys.Single(k=>k.physicalId=="key.10").downs==2 && result.chords.Single().count==1
                    && result.chords.Single().modifiers.Single()=="key.3A","discard tail, clear held state, retain configuration");
                Console.WriteLine("PASS Alt Modifier focus loss and Resume");
            }
            InitialForeground();
            ActivationTimeouts();
            Console.WriteLine("PASS Start and Resume from Recorder foreground, Shift gate and game focus loss");
            for(int i=0;i<160;i++) Scenario(i%8);
            Native.Reset();
            using(var c=new Capture(Native.Window,"selected dota2.exe",()=>Native.Now))
            {
                Native.Trusted=false; c.Arm(); Tick(c,100);
                Check(c.State=="Paused" && !Native.Registered,"unverified identity");
                Native.Trusted=true; Native.Released=false; c.Arm();
                for(int i=0;i<40;i++) Tick(c,400);
                Check(c.State=="Paused" && !Native.Registered,"held key on entry");
                Native.Released=true; Native.Signal=false; c.Arm();
                for(int i=0;i<40;i++) Tick(c,400);
                Check(c.State=="Paused" && !Native.Registered,"inaccessible keyboard looks neutral");
                var result=c.Finish();
                Check(result.activeMs==0 && result.quality.failureCode=="SHIFT_NOT_SEEN","zero duration diagnostic");
                Native.Signal=true;
                Ready(c);
                c.DeviceChanged(true);
                Check(c.State=="Paused" && !Native.Registered && c.PauseCode=="DEVICE_CHANGED","live arrival pauses");
                Ready(c);
                c.DeviceChanged(false);
                Check(c.State=="Paused" && !Native.Registered,"live removal pauses");
            }
            Console.WriteLine("PASS 8 focus/pause scenarios x 20, rejected identity and neutral-start timeout");
            return 0;
        }
    }
}
