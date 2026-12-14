using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Bindforge
{
    internal sealed class Capture : IDisposable
    {
        readonly Func<long> elapsed;
        readonly IntPtr window;
        readonly string target;
        readonly Native.WinEvent callback;
        readonly IntPtr buffer=Marshal.AllocHGlobal(64);
        readonly uint uiThread=Native.GetCurrentThreadId();
        IntPtr hook;
        readonly GameWindow game=new GameWindow();
        uint opened;
        long armTime,neutralSince=-1,lastTick,lastSeal,requested,recordingStarted;
        int token;
        bool subscribed,sessionNotify,armSignalSeen,shiftReleased;
        Snapshot prefix,pending;
        Session session;
        internal string State {get; private set;}
        internal string Fault {get; private set;}
        internal string PauseCode {get; private set;}
        internal long ConfirmedMs {get {return Checkpoint().activeMs;}}
        internal string Id {get {return session.Id;}}
        internal long Ms {get {return elapsed();}}
        internal long ArmRemainingMs {get {return Math.Max(0,15000-(Ms-armTime));}}
        internal long NeutralRemainingMs {get {return neutralSince<0 ? 0 : Math.Max(0,750-(Ms-neutralSince));}}
        internal string ArmStep {get {
            if (game.Handle==IntPtr.Zero) return "game";
            if (!shiftReleased) return "releaseShift";
            if (!armSignalSeen) return "pressShift";
            return neutralSince<0 ? "releaseAll" : "neutral";
        }}
        internal Capture(IntPtr handle,string path,Func<long> time=null,string altModifier=null)
        {
            session=new Session(altModifier);
            var clock=Stopwatch.StartNew();
            elapsed=time ?? (()=>clock.ElapsedMilliseconds);
            window=handle;
            target=path;
            callback=OnEvent;
            State="Paused";
        }
        internal void Arm()
        {
            if (State!="Paused" || Fault!=null) return;
            PauseCode=null;
            sessionNotify=Native.WTSRegisterSessionNotification(window,0);
            hook=Native.SetWinEventHook(Native.Foreground,Native.Marker,IntPtr.Zero,callback,0,0,0);
            if (hook==IntPtr.Zero || !sessionNotify) { Fail("WINDOW_NOTIFICATIONS"); return; }
            State="Armed";
            session.SetGap(Ms,"unknown");
            armTime=lastTick=Ms;
        }
        void WaitForGame(long now)
        {
            if (!Native.OnInputDesktop()) { Pause("unknown","INPUT_DESKTOP"); return; }
            if (now-armTime>15000)
            {
                Pause("unknown",game.Handle==IntPtr.Zero ? "NO_GAME_FOREGROUND" :
                    armSignalSeen ? "NEUTRAL_TIMEOUT" : "SHIFT_NOT_SEEN");
                return;
            }
            if (game.Handle==IntPtr.Zero)
            {
                var foreground=Native.GetForegroundWindow();
                if (foreground==IntPtr.Zero || foreground==window) return;
                if (!game.Pin(foreground,target)) { Pause("unknown","GAME_IDENTITY"); return; }
            }
            if (!game.Current()) { Pause("focusLost"); return; }
            // A zero GetAsyncKeyState can also mean access denied. First require a
            // positive, deliberate signal in the verified window, then neutral input.
            if (!armSignalSeen)
            {
                bool shiftDown=Native.ArmSignal();
                if (!shiftReleased) shiftReleased=!shiftDown;
                else armSignalSeen=shiftDown;
                return;
            }
            // DEVNOTIFY can announce devices already present. Keep the payload gate
            // closed while processing those arrivals and establishing neutral input.
            if (!subscribed)
            {
                if (!Native.Register(window)) { Fail("RAW_REGISTER"); return; }
                subscribed=true;
            }
            if (!Native.Neutral()) { neutralSince=-1; return; }
            if (neutralSince<0) neutralSince=now;
            if (now-neutralSince<750) return;
            opened=Native.Now;
            if (!game.Current()) { Pause("unknown","FOREGROUND_CHANGED"); return; }
            session.SetGap(now,null);
            prefix=session.Take(now,false);
            State="Recording";
            recordingStarted=lastSeal=now;
        }
        internal void Tick()
        {
            long now=Ms;
            if (State=="Paused") return;
            if (now-lastTick>500) { Pause("unknown","MESSAGE_LOOP_DELAY"); return; }
            lastTick=now;
            if (State=="Armed") { WaitForGame(now); return; }
            if (!game.Current() || !Native.OnInputDesktop()) { Pause("focusLost","FOREGROUND_CHANGED"); return; }
            if (pending!=null && now-requested>400) { Pause("unknown","CONFIRM_TIMEOUT"); return; }
            if (pending!=null || now-lastSeal<250) return;
            // Only a cumulative aggregate crosses this boundary. Foreground, desktop and
            // our marker share one ordered out-of-context WinEvent subscription.
            pending=session.Take(now,false);
            requested=now;
            token=token==Int32.MaxValue ? 1 : token+1;
            Native.NotifyWinEvent(Native.Marker,window,-4,token);
        }
        void OnEvent(IntPtr source,uint evt,IntPtr hwnd,int obj,int child,uint thread,uint time)
        {
            if (source!=hook || State=="Paused") return;
            if (evt==Native.DesktopSwitch) { Pause("unknown","INPUT_DESKTOP"); return; }
            if (evt==Native.Foreground && game.Handle!=IntPtr.Zero)
            {
                if (hwnd!=game.Handle || State=="Recording") Pause("focusLost","FOREGROUND_CHANGED");
                return;
            }
            if (evt!=Native.Marker || hwnd!=window || obj!=-4 || child!=token || thread!=uiThread || pending==null) return;
            if (Ms-requested>400) { Pause("unknown","CONFIRM_TIMEOUT"); return; }
            if (!game.Current() || !Native.OnInputDesktop()) { Pause("unknown","FOREGROUND_CHANGED"); return; }
            prefix=pending;
            pending=null;
            lastSeal=requested;
        }
        internal void Raw(IntPtr raw,uint stamp)
        {
            if (State!="Recording") return;
            if (!game.Current()) { Pause("unknown","FOREGROUND_CHANGED"); return; }
            // Registration now precedes the gate. Never read a packet queued on
            // or before the boundary, including the opening timer tick itself.
            if (Ms-recordingStarted<=80 && unchecked((int)(stamp-opened))<=0) return;
            if (!Native.Fresh(stamp,opened,Native.Now) || Ms-lastTick>500)
            { Pause("unknown","RAW_STALE"); return; }
            try
            {
                uint size;
                if (!Native.Read(raw,buffer,out size)) { Pause("unknown","RAW_READ"); return; }
                if (!game.Current()) { Pause("unknown","FOREGROUND_CHANGED"); return; }
                if (!Native.Decode(buffer,size,session,Ms))
                {
                    long over=session.Quality.overrun, unknown=session.Quality.unknownCode;
                    Pause("unknown","RAW_DECODE");
                    session.Quality.overrun=over;
                    session.Quality.unknownCode=unknown;
                }
            }
            finally { for(int i=0;i<64;i+=8) Marshal.WriteInt64(buffer,i,0); }
        }
        internal void DeviceChanged(bool arrival)
        {
            if (State=="Armed" && subscribed && arrival) { neutralSince=-1; return; }
            if (State!="Paused") Pause("unknown","DEVICE_CHANGED");
        }
        internal void Pause(string reason,string code=null)
        {
            string prior=State;
            State="Paused"; // close gate before teardown or any I/O
            if (prior=="Recording")
            {
                session=new Session(prefix,"unknown");
                session.Quality.focusUncertain++;
            }
            else if (prior=="Armed" && reason=="unknown") session.Quality.focusUncertain++;
            session.SetGap(Ms,reason);
            pending=prefix=null;
            if (subscribed && !Native.Register(IntPtr.Zero)) Fault="RAW_UNREGISTER";
            subscribed=false;
            var old=hook;
            hook=IntPtr.Zero;
            if (old!=IntPtr.Zero && !Native.UnhookWinEvent(old)) Fault="WINDOW_UNHOOK";
            if (sessionNotify && !Native.WTSUnRegisterSessionNotification(window)) Fault="SESSION_UNREGISTER";
            sessionNotify=false;
            game.Release();
            armSignalSeen=false;
            shiftReleased=false;
            neutralSince=-1;
            if (Fault!=null) session.Quality.failureCode=Fault;
            if (code!=null || prior!="Paused") PauseCode=code;
        }
        internal void Fail(string code) { Pause("unknown"); Fault=code; session.Quality.failureCode=code; }
        internal Snapshot Checkpoint() { return State=="Recording" ? prefix : session.Take(Ms,false); }
        internal Snapshot Finish()
        {
            Pause("paused");
            if (ConfirmedMs==0 && session.Quality.failureCode==null)
                session.Quality.failureCode=PauseCode ?? "NO_CONFIRMED_INPUT";
            return session.Take(Ms,true);
        }
        public void Dispose() { Pause("paused"); Marshal.FreeHGlobal(buffer); }
    }
}
