using System;
using System.Collections.Generic;
using System.IO;
using System.Globalization;
using System.Linq;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Xml;

namespace Bindforge
{
    internal sealed class Store : IDisposable
    {
        const int Limit = 16 * 1024 * 1024;
        readonly string dir;
        readonly FileStream writer;
        internal static readonly JavaScriptSerializer Json = new JavaScriptSerializer {MaxJsonLength=Limit};
        static readonly JavaScriptSerializer CurrentJson = new JavaScriptSerializer {MaxJsonLength=Limit};
        const long MaxSafeInteger = 9007199254740991L;
        static Store() { CurrentJson.RegisterConverters(new[]{new KeyTotalV2Converter()}); }
        sealed class KeyTotalV2Converter : JavaScriptConverter
        {
            public override IEnumerable<Type> SupportedTypes { get { return new[]{typeof(KeyTotal)}; } }
            public override IDictionary<string,object> Serialize(object obj, JavaScriptSerializer serializer)
            {
                var key=(KeyTotal)obj;
                return new Dictionary<string,object> {
                    {"physicalId",key.physicalId}, {"downs",key.downs}, {"completedHolds",key.completedHolds},
                    {"totalHoldMs",key.totalHoldMs}, {"interruptedHolds",key.interruptedHolds}
                };
            }
            public override object Deserialize(IDictionary<string,object> data, Type type, JavaScriptSerializer serializer)
            { throw new NotSupportedException(); }
        }
        internal static string Serialize(Snapshot s)
        {
            if (s.schemaVersion==3) return CurrentJson.Serialize(s);
            // Legacy checkpoints must retain their exact field set, even when the new setting is null.
            return (s.schemaVersion==1 ? Json : CurrentJson).Serialize(new {
                s.schemaVersion, s.recorderVersion, s.gameId, s.sessionId, s.startedUtc, s.endedUtc,
                s.layoutRevision, s.keyMapVersion, s.elapsedMs, s.activeMs, s.focusGaps, s.keys,
                s.chords, s.wheel, s.quality
            });
        }
        static XmlElement ReadShape(string json)
        {
            var quotas=new XmlDictionaryReaderQuotas {MaxDepth=32,MaxStringContentLength=Limit,MaxArrayLength=Limit};
            using (var reader=JsonReaderWriterFactory.CreateJsonReader(Utf8.GetBytes(json),quotas))
            {
                var doc=new XmlDocument();
                doc.Load(reader);
                return doc.DocumentElement;
            }
        }
        static bool SameShape(XmlElement input,XmlElement expected)
        {
            string type=input.GetAttribute("type");
            if (input.Name!=expected.Name || type!=expected.GetAttribute("type")
                || input.Attributes.Count!=expected.Attributes.Count) return false;
            if (type!="array" && type!="object") return input.InnerText==expected.InnerText;
            IEnumerable<XmlElement> actual=input.ChildNodes.OfType<XmlElement>();
            IEnumerable<XmlElement> canonical=expected.ChildNodes.OfType<XmlElement>();
            if (type=="object")
            {
                actual=actual.OrderBy(e=>e.Name,StringComparer.Ordinal);
                canonical=canonical.OrderBy(e=>e.Name,StringComparer.Ordinal);
            }
            return input.ChildNodes.Count==expected.ChildNodes.Count && actual.Zip(canonical,SameShape).All(equal=>equal);
        }
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false,true);
        public Store(string folder)
        {
            if (!Path.IsPathRooted(folder) || folder.StartsWith(@"\\") ||
                new DriveInfo(Path.GetPathRoot(folder)).DriveType!=DriveType.Fixed)
                throw new IOException("Local profile folder required");
            for (var parent=new DirectoryInfo(folder); parent!=null; parent=parent.Parent)
                if (parent.Exists && (parent.Attributes & FileAttributes.ReparsePoint)!=0)
                    throw new IOException("Redirected session folder");
            dir=folder;
            Directory.CreateDirectory(dir);
            writer=new FileStream(Path.Combine(dir,"recorder.lock"), FileMode.OpenOrCreate,
                FileAccess.ReadWrite,FileShare.None,1, FileOptions.DeleteOnClose);
        }
        string FileFor(string id,string suffix)
        {
            Guid guid;
            if (!Guid.TryParseExact(id,"D",out guid)) throw new InvalidDataException("Session ID");
            return Path.Combine(dir,guid.ToString("D")+suffix);
        }
        internal void Save(Snapshot s,bool final)
        {
            string tmp=FileFor(s.sessionId,".tmp"), dest=FileFor(s.sessionId, final ? ".json" : ".pending");
            if (!Valid(s,s.sessionId)) throw new InvalidDataException("Snapshot contract");
            byte[] data=Utf8.GetBytes(Serialize(s));
            if (data.Length > Limit) throw new InvalidDataException("Snapshot size");
            using (var f=new FileStream(tmp,FileMode.Create,FileAccess.Write,FileShare.None))
            {
                f.Write(data,0,data.Length);
                f.Flush(true);
            }
            if (File.Exists(dest)) File.Replace(tmp,dest,null);
            else File.Move(tmp,dest);
            if (final) File.Delete(FileFor(s.sessionId,".pending"));
        }
        internal void Discard(string id)
        {
            File.Delete(FileFor(id,".tmp"));
            File.Delete(FileFor(id,".pending"));
        }
        public string[] Unfinished()
        {
            return Directory.EnumerateFiles(dir).Where(p=>p.EndsWith(".pending") || p.EndsWith(".tmp"))
                .Select(Path.GetFileNameWithoutExtension).Where(IsId).Distinct().ToArray();
        }
        static bool IsId(string id) { Guid g; return Guid.TryParseExact(id,"D",out g); }
        static bool Key(string id) { return id!=null && Regex.IsMatch(id,@"\A(key\.(E[01]\.)?[0-9A-F]{2}|mouse\.button[1-5])\z"); }
        internal static bool Valid(Snapshot s,string id)
        {
            DateTime utc;
            if (s==null || s.sessionId!=id || !IsId(id) || s.schemaVersion<1 || s.schemaVersion>3 || s.gameId!="dota2"
                || (s.altModifierPhysicalId!=null && (s.schemaVersion!=3 ||
                    !Regex.IsMatch(s.altModifierPhysicalId,@"\A(key\.(E[01]\.)?(?!00)[0-7][0-9A-F]|mouse\.button[1-5])\z")))
                || (s.schemaVersion==1 ? s.recorderVersion!="0.1.0" && s.recorderVersion!="0.1.1" :
                    String.IsNullOrEmpty(s.recorderVersion) || !Regex.IsMatch(s.recorderVersion,@"\A[0-9]+\.[0-9]+\.[0-9]+\z"))
                || !DateTime.TryParseExact(s.startedUtc,"o",CultureInfo.InvariantCulture,DateTimeStyles.RoundtripKind,out utc) || utc.Kind!=DateTimeKind.Utc
                || (s.endedUtc!=null && (!DateTime.TryParseExact(s.endedUtc,"o",CultureInfo.InvariantCulture,DateTimeStyles.RoundtripKind,out utc) || utc.Kind!=DateTimeKind.Utc))
                || s.quality==null || s.keys==null || s.chords==null
                || s.focusGaps==null || s.wheel==null || s.wheel.Length!=4 || s.wheel.Any(w=>w<0)
                || s.elapsedMs<0 || s.activeMs<0 || s.activeMs>s.elapsedMs || s.quality.lastCheckpointOffsetMs!=s.elapsedMs
                || s.quality.unmatchedUp<0 || s.quality.unknownCode<0 || s.quality.overrun<0 || s.quality.focusUncertain<0
                || !s.quality.chatMayBeIncluded || !s.quality.layoutChangedOrUnknown || s.layoutRevision!=null
                || s.keyMapVersion!="win32-set1-v1" || (s.quality.status!="partial" && s.quality.status!="complete")) return false;
            if (s.quality.failureCode!=null && !new[]{"WINDOW_NOTIFICATIONS","RAW_REGISTER","RAW_UNREGISTER",
                "WINDOW_UNHOOK","SESSION_UNREGISTER","CHECKPOINT_WRITE","START_WRITE","FINAL_WRITE",
                "INPUT_DESKTOP","NO_GAME_FOREGROUND","NEUTRAL_TIMEOUT","SHIFT_NOT_SEEN","GAME_IDENTITY",
                "FOREGROUND_CHANGED","MESSAGE_LOOP_DELAY","CONFIRM_TIMEOUT","RAW_STALE","RAW_READ","RAW_DECODE",
                "DEVICE_CHANGED","SESSION_CHANGED","NO_CONFIRMED_INPUT"}.Contains(s.quality.failureCode)) return false;
            long end=0, inactive=0;
            foreach (var g in s.focusGaps)
            {
                if (g==null || g.startOffsetMs<end || g.endOffsetMs<=g.startOffsetMs || g.endOffsetMs>s.elapsedMs
                    || (g.reason!="paused" && g.reason!="focusLost" && g.reason!="unknown")) return false;
                end=g.endOffsetMs;
                inactive+=end-g.startOffsetMs;
            }
            var ids=new HashSet<string>();
            foreach (var k in s.keys)
                if (k==null || !Key(k.physicalId) || !ids.Add(k.physicalId) || k.downs<=0 || k.repeatMakes<0
                    || k.totalHoldMs<0 || k.interruptedHolds<0 || k.completedHolds<0 || k.downs-k.completedHolds!=k.interruptedHolds) return false;
            if (s.activeMs!=s.elapsedMs-inactive || !s.chords.All(c=>c!=null && ids.Contains(c.physicalId)
                && c.count>0 && c.modifiers!=null && c.modifiers.Length>0 && c.modifiers.All(m=>ids.Contains(m) && Session.IsModifier(m,s.altModifierPhysicalId))))
                return false;
            if (s.schemaVersion==1) return true;
            if (s.elapsedMs>MaxSafeInteger || s.wheel.Any(w=>w>MaxSafeInteger)
                || new[]{s.quality.unmatchedUp,s.quality.unknownCode,s.quality.overrun,s.quality.focusUncertain}.Any(n=>n>MaxSafeInteger)
                || s.keys.Any(k=>k.downs>MaxSafeInteger || k.totalHoldMs>MaxSafeInteger || (k.completedHolds==0 && k.totalHoldMs!=0)))
                return false;
            var remaining=s.keys.ToDictionary(k=>k.physicalId,k=>k.downs);
            var combinations=new HashSet<string>(StringComparer.Ordinal);
            foreach (var c in s.chords)
            {
                if (Session.IsModifier(c.physicalId,s.altModifierPhysicalId) || !c.modifiers.SequenceEqual(c.modifiers.Distinct().OrderBy(m=>m,StringComparer.Ordinal))
                    || !combinations.Add(c.physicalId+":"+String.Join("+",c.modifiers)) || c.count>remaining[c.physicalId])
                    return false;
                remaining[c.physicalId]-=c.count;
            }
            if (s.endedUtc!=null && (s.quality.crashRecovered || (s.activeMs==0 && s.quality.failureCode==null))) return false;
            return s.quality.status!="complete" || (s.endedUtc!=null && s.activeMs>0 && s.quality.failureCode==null
                && s.quality.unmatchedUp==0 && s.quality.unknownCode==0 && s.quality.overrun==0 && s.quality.focusUncertain==0
                && s.keys.All(k=>k.interruptedHolds==0));
        }
        Snapshot Read(string path,string id)
        {
            try
            {
                var f=new FileInfo(path);
                if (!f.Exists || f.Length>Limit) return null;
                var raw=File.ReadAllText(path,Utf8);
                var s=Json.Deserialize<Snapshot>(raw);
                // Object field order varies with reflection. Compare typed JSON structure
                // to reject extra, missing or duplicate fields without depending on order.
                if (!Valid(s,id)) return null;
                string canonical=Serialize(s);
                return (canonical==raw || SameShape(ReadShape(raw),ReadShape(canonical))) ? s : null;
            }
            catch (Exception ex)
            {
                if (ex is IOException || ex is ArgumentException || ex is InvalidOperationException || ex is XmlException
                    || ex is FormatException || ex is OverflowException) return null;
                throw;
            }
        }
        internal Snapshot Recover(string id)
        {
            if (File.Exists(FileFor(id,".json")))
            {
                if (Read(FileFor(id,".json"),id)==null) throw new InvalidDataException("Invalid final file");
                Discard(id);
                return null;
            }
            return new[]{Read(FileFor(id,".pending"),id),Read(FileFor(id,".tmp"),id)}
                .Where(s=>s!=null).OrderByDescending(s=>s.elapsedMs).FirstOrDefault();
        }
        internal void KeepRecovered(Snapshot s)
        {
            // Promote the only surviving .tmp before Save can reuse that name.
            var tmp=FileFor(s.sessionId,".tmp");
            var pending=FileFor(s.sessionId,".pending");
            var temporary=Read(tmp,s.sessionId);
            if (temporary!=null && temporary.elapsedMs==s.elapsedMs)
            {
                if (File.Exists(pending)) File.Replace(tmp,pending,null);
                else File.Move(tmp,pending);
            }
            s.endedUtc=null;
            s.quality.status="partial";
            s.quality.crashRecovered=true;
            Save(s,true);
        }
        public void Dispose() { writer.Dispose(); }
    }
}
