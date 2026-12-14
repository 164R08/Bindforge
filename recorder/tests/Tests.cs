using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace Bindforge
{
    internal static class Tests
    {
        static int passed;
        static readonly IntPtr keyboard=new IntPtr(7),second=new IntPtr(8);
        static void Assert(bool value,string label) { if(!value) throw new Exception(label); }
        static void Run(string name,Action test) { test(); Console.WriteLine("PASS "+name); passed++; }
        static KeyTotal K(Snapshot s,string key) {return s.keys.Single(k=>k.physicalId==key);}
        static Session Active() {var s=new Session(); s.SetGap(10,null); return s;}
        static Snapshot Example(string alt=null)
        {
            var s=new Session(alt);
            s.SetGap(10,null);
            s.Button(keyboard,alt ?? "key.38",true,20);
            s.Button(keyboard,"key.10",true,30);
            s.Button(keyboard,"key.10",true,80);
            s.Button(keyboard,"key.10",false,150);
            s.Button(keyboard,alt ?? "key.38",false,160);
            s.Wheel(false,-120);
            s=new Session(s.Take(450,false),"unknown");
            s.Quality.focusUncertain++;
            s.SetGap(480,"focusLost");
            var snap=s.Take(500,true);
            snap.startedUtc="2026-12-09T12:00:00.0000000Z";
            snap.endedUtc="2026-12-09T12:00:00.5000000Z";
            snap.sessionId="00000000-0000-4000-8000-000000000001";
            return snap;
        }
        static void Counts()
        {
            var s=Active();
            foreach(var key in new[]{"key.10","key.12","mouse.button1","mouse.button4","mouse.button5"})
            {
                int count=key.EndsWith("4")||key.EndsWith("5") ? 10 : 60;
                for(int i=0;i<count;i++) { s.Button(keyboard,key,true,20+2*i); s.Button(keyboard,key,false,21+2*i); }
                var k=K(s.Take(200,true),key);
                Assert(k.downs==count && k.completedHolds==count && k.totalHoldMs==count,"counts");
            }
        }
        static void Chords()
        {
            var s=Active();
            for(int i=0;i<10;i++)
            {
                long t=20+100*i;
                s.Button(keyboard,"key.10",true,t);
                s.Button(keyboard,"key.38",true,t+1);
                s.Button(keyboard,"key.10",false,t+2);
                s.Button(keyboard,"key.10",true,t+3);
                s.Button(keyboard,"key.10",true,t+4);
                s.Button(keyboard,"key.38",false,t+5);
                s.Button(keyboard,"key.10",false,t+6);
                s.Button(keyboard,"key.E0.1D",true,t+7);
                s.Button(second,"mouse.button1",true,t+8);
                s.Button(second,"mouse.button1",false,t+9);
                s.Button(keyboard,"key.E0.1D",false,t+10);
            }
            var snap=s.Take(1100,true);
            Assert(snap.chords.Length==2 && snap.chords.All(c=>c.count==10),"combos");
            Assert(snap.chords.Any(c=>c.physicalId=="key.10" && c.modifiers.Single()=="key.38"),"alt");
            Assert(snap.chords.Any(c=>c.physicalId=="mouse.button1" && c.modifiers.Single()=="key.E0.1D"),"right ctrl");
            var q=K(snap,"key.10");
            Assert(q.downs==20 && q.repeatMakes==10 && q.totalHoldMs==50,"repeat & holds");
        }
        static void Gaps()
        {
            var s=Active();
            s.Button(keyboard,"key.10",true,20);
            s.Button(second,"key.10",true,22);
            s.Button(keyboard,"key.10",false,25);
            s.SetGap(30,"paused");
            for(int i=0;i<20;i++) { s.Button(second,"key.2C",true,31+i); s.Wheel(false,120); }
            s.SetGap(55,"unknown");
            s.SetGap(60,null);
            s.Button(keyboard,"key.10",false,61);
            var snap=s.Take(90,true);
            var q=K(snap,"key.10");
            Assert(q.interruptedHolds==1 && q.completedHolds==1 && q.totalHoldMs==5 && q.downs==2,"per device");
            Assert(snap.keys.Length==1 && snap.wheel.Sum()==0 && snap.activeMs==50 && snap.quality.unmatchedUp==1,"pause");
        }
        static void Prefix()
        {
            var s=Active();
            s.Button(keyboard,"key.38",true,20);
            var sealedPrefix=s.Take(40,false);
            s.Button(keyboard,"key.2C",true,41);
            s.Button(keyboard,"key.38",false,43);
            s=new Session(sealedPrefix,"unknown");
            s.SetGap(47,"focusLost");
            s.SetGap(50,null);
            s.Button(keyboard,"key.10",true,55);
            var snap=s.Take(60,true);
            Assert(snap.keys.All(k=>k.physicalId!="key.2C") && snap.chords.Length==0,"uncertain suffix");
            Assert(K(snap,"key.38").interruptedHolds==1 && snap.activeMs==40,"sealed holds and gaps");
            Assert(Native.Fresh(1,0xfffffff0,3) && !Native.Fresh(3,3,3) && !Native.Fresh(3,5,6)
                && !Native.Fresh(20,10,101),"queue age and wrap");
        }
        static void Packets()
        {
            var s=Active();
            IntPtr p=Marshal.AllocHGlobal(64);
            try
            {
                Marshal.Copy(new byte[64],0,p,64);
                Marshal.WriteIntPtr(p,8,keyboard);
                Marshal.WriteInt32(p,0,1);
                Marshal.WriteInt16(p,24,0x1d);
                Marshal.WriteInt16(p,26,2);
                Assert(Native.Decode(p,40,s,20),"keyboard");
                Marshal.WriteInt32(p,0,0);
                Marshal.WriteInt16(p,28,0x0451); // left, middle, X1 down + negative wheel
                Marshal.WriteInt16(p,30,-120);
                Assert(Native.Decode(p,48,s,30),"mouse");
                Marshal.WriteInt16(p,28,0x08A2);
                Marshal.WriteInt16(p,30,30);
                Assert(Native.Decode(p,48,s,50),"all flags");
                var snap=s.Take(60,false);
                Assert(snap.chords.Length==3 && snap.wheel.SequenceEqual(new long[]{0,120,30,0})
                    && K(snap,"mouse.button4").totalHoldMs==20,"mouse flags, horizontal wheel");
                Marshal.WriteInt32(p,0,1); Marshal.WriteInt16(p,24,255);
                Assert(!Native.Decode(p,40,s,70) && s.Quality.overrun==1,"overrun");
                Marshal.WriteInt16(p,24,0);
                Assert(!Native.Decode(p,40,s,71) && s.Quality.unknownCode==1,"unknown");
                var custom=new Session("key.3A");
                custom.SetGap(1,null);
                Marshal.WriteInt16(p,24,0x3A); Marshal.WriteInt16(p,26,0);
                Assert(Native.Decode(p,40,custom,10),"physical Caps Lock");
                Marshal.WriteInt32(p,0,0); Marshal.WriteInt16(p,28,1);
                Assert(Native.Decode(p,48,custom,20),"mouse under Caps Lock");
                var combo=custom.Take(30,false).chords.Single();
                Assert(combo.physicalId=="mouse.button1" && combo.modifiers.Single()=="key.3A","Caps Lock packet chord");
            }
            finally {Marshal.FreeHGlobal(p);}
        }
        static void Files(string dir)
        {
            var s=Example();
            s.endedUtc=null; s.quality.status="partial";
            string path=Path.Combine(dir,s.sessionId);
            using(var store=new Store(dir))
            {
                store.Save(s,false);
                bool locked=false;
                try { using(var other=new Store(dir)) {} } catch(IOException) { locked=true; }
                Assert(locked,"exclusive writer");
                File.WriteAllText(path+".tmp","{");
                Assert(store.Recover(s.sessionId).elapsedMs==500,"torn temp");
                s.elapsedMs+=10; s.activeMs+=10; s.quality.lastCheckpointOffsetMs+=10;
                File.WriteAllText(path+".tmp",Store.Serialize(s));
                var latest=store.Recover(s.sessionId);
                Assert(latest.elapsedMs==510,"newer complete temp");
                File.Delete(path+".pending");
                store.KeepRecovered(latest);
                var recovered=Store.Json.Deserialize<Snapshot>(File.ReadAllText(path+".json"));
                Assert(recovered.quality.crashRecovered && recovered.quality.status=="partial" && recovered.endedUtc==null,"recovery flags");
                Assert(store.Unfinished().Length==0 && Store.Valid(recovered,s.sessionId),"cleanup");
                File.Delete(path+".json");
                store.Save(s,false);
                using(var deny=new FileStream(path+".tmp",FileMode.Create,FileAccess.Write,FileShare.None))
                {
                    bool failed=false;
                    try {store.Save(s,false);} catch(IOException) {failed=true;}
                    Assert(failed && store.Recover(s.sessionId).elapsedMs==510,"write failure preserves previous");
                }
                File.WriteAllText(path+".pending","{}");
                Assert(store.Recover(s.sessionId)==null,"no valid snapshot");
                store.Discard(s.sessionId);
            }
        }
        static void Fields(object item,string expected)
        {
            var actual=((Dictionary<string,object>)item).Keys;
            Assert(actual.OrderBy(s=>s).SequenceEqual(expected.Split(' ').OrderBy(s=>s)),"disk field contract");
        }
        static void Contract()
        {
            var snapshot=Example();
            var obj=(Dictionary<string,object>)Store.Json.DeserializeObject(Store.Serialize(snapshot));
            Fields(obj,"schemaVersion recorderVersion gameId sessionId startedUtc endedUtc layoutRevision keyMapVersion altModifierPhysicalId elapsedMs activeMs focusGaps keys chords wheel quality");
            Assert(snapshot.schemaVersion==3 && snapshot.recorderVersion=="0.1.3" && obj["altModifierPhysicalId"]==null,"default mode");
            Fields(obj["quality"],"status failureCode lastCheckpointOffsetMs unmatchedUp unknownCode overrun focusUncertain crashRecovered chatMayBeIncluded layoutChangedOrUnknown");
            foreach(var k in (object[])obj["keys"]) Fields(k,"physicalId downs completedHolds totalHoldMs interruptedHolds");
            foreach(var c in (object[])obj["chords"]) Fields(c,"physicalId modifiers count");
            foreach(var g in (object[])obj["focusGaps"]) Fields(g,"startOffsetMs endOffsetMs reason");
            Assert(Store.Valid(snapshot,snapshot.sessionId),"example");
            snapshot.chords[0].count=2;
            Assert(!Store.Valid(snapshot,snapshot.sessionId),"chord count exceeds physical presses");
        }
        static void LegacyFiles(string dir)
        {
            foreach(string version in new[]{"0.1.0","0.1.1"})
            {
                var legacy=Example();
                legacy.schemaVersion=1;
                legacy.recorderVersion=version;
                legacy.endedUtc=null;
                string path=Path.Combine(dir,legacy.sessionId);
                var raw=Store.Serialize(legacy);
                using(var store=new Store(dir))
                {
                    File.WriteAllText(path+".pending",raw.Replace("\"downs\":1","\"downs\":1,\"downs\":1"));
                    Assert(store.Recover(legacy.sessionId)==null,"reject duplicate properties");
                    File.WriteAllText(path+".pending",raw);
                    var recovered=store.Recover(legacy.sessionId);
                    Assert(recovered!=null && K(recovered,"key.10").repeatMakes==1,
                        "read legacy checkpoint "+version+" ("+(recovered==null ? "missing" : K(recovered,"key.10").repeatMakes.ToString())+")");
                    store.KeepRecovered(recovered);
                    var final=File.ReadAllText(path+".json");
                    Assert(final.Contains("\"schemaVersion\":1") && final.Contains("\"repeatMakes\":1") && !final.Contains("altModifierPhysicalId"),"keep legacy format");
                    Assert(store.Recover(legacy.sessionId)==null && File.ReadAllText(path+".json")==final,"preserve legacy final");
                    File.Delete(path+".json");
                }
            }
        }
        static void AltModifiers()
        {
            foreach(string alt in new[]{"key.3A","key.39","key.38","key.E0.38","mouse.button4","mouse.button5"})
            {
                var s=new Session(alt);
                s.SetGap(1,null);
                s.Button(keyboard,alt,true,2);
                for(int i=0;i<8;i++)
                {
                    var target=i<5 ? "key.10" : "mouse.button1";
                    s.Button(second,target,true,10+i*3);
                    s.Button(second,target,true,11+i*3);
                    s.Button(second,target,false,12+i*3);
                }
                s.Button(keyboard,alt,false,40);
                var snap=s.Take(50,true);
                Assert(Store.Valid(snap,snap.sessionId) && snap.altModifierPhysicalId==alt && K(snap,alt).downs==1
                    && K(snap,alt).totalHoldMs==38 && snap.chords.Length==2
                    && snap.chords.All(c=>c.modifiers.Single()==alt)
                    && snap.chords.Single(c=>c.physicalId=="key.10").count==5
                    && snap.chords.Single(c=>c.physicalId=="mouse.button1").count==3,"custom modifier "+alt);
            }
            var plain=Active();
            plain.Button(keyboard,"key.3A",true,20);
            plain.Button(keyboard,"key.10",true,21);
            Assert(plain.Take(22,false).chords.Length==0,"default Caps Lock is ordinary");
            var mixed=new Session("key.3A");
            mixed.SetGap(1,null);
            mixed.Button(keyboard,"key.10",true,2);
            mixed.Button(keyboard,"key.3A",true,3);
            mixed.Button(keyboard,"key.10",false,4);
            mixed.Button(keyboard,"key.1D",true,5);
            mixed.Button(keyboard,"key.38",true,6);
            mixed.Button(keyboard,"key.10",true,7);
            var chord=mixed.Take(8,false).chords.Single();
            Assert(chord.count==1 && chord.modifiers.SequenceEqual(new[]{"key.1D","key.38","key.3A"}),"physical Alt distinct and no retroactive chord");
        }
        static void VersionedFiles(string dir)
        {
            using(var store=new Store(dir))
            {
                foreach(int version in new[]{2,3})
                {
                    var s=Example(version==3 ? "key.3A" : null);
                    s.schemaVersion=version;
                    if(version==2) s.recorderVersion="0.1.2";
                    s.endedUtc=null;
                    var path=Path.Combine(dir,s.sessionId);
                    store.Save(s,false);
                    var json=File.ReadAllText(path+".pending");
                    Assert(!json.Contains("repeatMakes") && json.Contains("altModifierPhysicalId")== (version==3),"schema fields");
                    if(version==3)
                    {
                        foreach(string invalid in new[]{ "mouse.button6", "key.00", "key.80", "key.10", "key.39" })
                        {
                            File.WriteAllText(path+".pending",json.Replace("\"altModifierPhysicalId\":\"key.3A\"",
                                "\"altModifierPhysicalId\":\""+invalid+"\""));
                            Assert(store.Recover(s.sessionId)==null,"reject inconsistent modifier "+invalid);
                        }
                        File.WriteAllText(path+".pending",json);
                    }
                    var recovered=store.Recover(s.sessionId);
                    Assert(recovered!=null && recovered.schemaVersion==version && recovered.altModifierPhysicalId==s.altModifierPhysicalId,"checkpoint mode");
                    store.KeepRecovered(recovered);
                    Assert(File.ReadAllText(path+".json").Contains("altModifierPhysicalId")== (version==3),"recovery keeps version");
                    File.Delete(path+".json");
                }
            }
        }
        static void Crash(string dir)
        {
            var info=new ProcessStartInfo(Application.ExecutablePath,"--crash \""+dir+"\"")
                {UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true};
            using(var child=Process.Start(info))
            {
                try
                {
                    var ready=child.StandardOutput.ReadLineAsync();
                    Assert(ready.Wait(5000) && ready.Result=="READY","child checkpoint");
                    child.Kill(); Assert(child.WaitForExit(5000),"kill");
                }
                finally {if(!child.HasExited) child.Kill();}
            }
            using(var store=new Store(dir))
            {
                var id=store.Unfinished().Single();
                var s=store.Recover(id);
                Assert(s.elapsedMs==40 && s.endedUtc==null && K(s,"key.10").interruptedHolds==1
                    && s.altModifierPhysicalId=="mouse.button4" && s.chords.Single().modifiers.Single()=="mouse.button4","crash prefix");
                store.KeepRecovered(s);
                Assert(store.Unfinished().Length==0,"recovery idle");
            }
        }
        static void Markers()
        {
            using(var w=new Form())
            {
                var handle=w.Handle;
                int seen=0;
                Native.WinEvent cb=delegate(IntPtr h,uint evt,IntPtr hwnd,int obj,int child,uint tid,uint time) {
                    if(evt==Native.Marker && hwnd==handle && child==42 && tid==Native.GetCurrentThreadId()) seen++;
                };
                IntPtr hook=Native.SetWinEventHook(Native.Foreground,Native.Marker,IntPtr.Zero,cb,0,0,0);
                Assert(hook!=IntPtr.Zero,"WinEvent registration");
                try
                {
                    Native.NotifyWinEvent(Native.Marker,handle,-4,42);
                    var watch=Stopwatch.StartNew();
                    while(seen==0 && watch.ElapsedMilliseconds<2000) {Application.DoEvents(); Thread.Sleep(5);}
                    Assert(seen==1,"ordered marker callback");
                }
                finally { Native.UnhookWinEvent(hook); GC.KeepAlive(cb); }
            }
        }
        static void StoppedWindow(string dir)
        {
            using (var form=new RecorderForm(Path.Combine(dir,"unused")))
            {
                var hwnd=form.Handle;
                Assert(hwnd!=IntPtr.Zero && form.Text.EndsWith("Stopped"),"stopped window");
                var picker=form.Controls[0].Controls.OfType<ComboBox>().Single();
                Assert(picker.Enabled && picker.SelectedIndex==0 && picker.Items.Count==387
                    && picker.Items.Cast<object>().Any(item=>item.ToString().Contains("Caps Lock")),"modifier picker");
                var buttons=form.Controls[0].Controls.OfType<FlowLayoutPanel>().Single().Controls.OfType<Button>().ToArray();
                Assert(buttons.Length==4 && buttons.All(b=>!b.Enabled),"start requires target and consent");
                Assert(!Directory.Exists(Path.Combine(dir,"unused")),"no startup capture files");
                using(var cap=new Capture(hwnd,""))
                {
                    cap.Arm(); Assert(cap.State=="Armed","actual session and focus notifications: "+cap.Fault);
                    cap.Pause("paused"); Assert(cap.Fault==null,"unsubscribe: "+cap.Fault);
                }
            }
        }
        [STAThread] static int Main(string[] args)
        {
            if(args.Length==2 && args[0]=="--crash")
            {
                using(var store=new Store(args[1]))
                {
                    var s=new Session("mouse.button4"); s.SetGap(10,null);
                    s.Button(second,"mouse.button4",true,20); s.Button(keyboard,"key.10",true,25);
                    store.Save(s.Take(40,false),false);
                    File.WriteAllText(Path.Combine(args[1],s.Id+".tmp"),"{");
                    Console.WriteLine("READY"); Console.Out.Flush(); Thread.Sleep(15000);
                }
                return 0;
            }
            if(args.Length==1 && args[0]=="--example") {Console.WriteLine(Store.Serialize(Example("key.3A"))); return 0;}
            string dir=Directory.CreateDirectory(Path.Combine(Path.GetTempPath(),"bindforge-test-"+Guid.NewGuid())).FullName;
            try
            {
                Run("reference counts",Counts);
                Run("Alt Modifier, physical sides, mouse and repeats",AltModifiers);
                Run("v2 and v3 recovery, strict modifier field",()=>VersionedFiles(dir));
                Run("modifiers, order, repeats and hold sums",Chords);
                Run("pause, gaps and two keyboards",Gaps);
                Run("discard unconfirmed suffix, stale and wrapped message time",Prefix);
                Run("Win32 physical packet layouts",Packets);
                Run("exact JSON field allowlist and example invariants",Contract);
                Run("atomic snapshots, failed writes, recovery, delete and writer lock",()=>Files(dir));
                Run("legacy 0.1.0 and 0.1.1 recovery and final files",()=>LegacyFiles(dir));
                Run("forcibly killed writer with interrupted temporary file",()=>Crash(dir));
                Run("Windows WinEvent acknowledgement without capture",Markers);
                Run("stopped Windows form and disabled recording controls",()=>StoppedWindow(dir));
                Console.WriteLine(passed+" groups passed"); return 0;
            }
            catch(Exception e) {Console.Error.WriteLine(e); return 1;}
            finally {Directory.Delete(dir,true);}
        }
    }
}
