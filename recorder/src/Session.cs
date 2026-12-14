using System;
using System.Collections.Generic;
using System.Linq;

namespace Bindforge
{
    // The disk model contains totals and focus intervals only.
    public class KeyTotal
    {
        public string physicalId;
        public long downs, repeatMakes, completedHolds, totalHoldMs, interruptedHolds;
        public KeyTotal Copy() { return (KeyTotal)MemberwiseClone(); }
    }
    public class Chord { public string physicalId; public string[] modifiers; public long count; }
    public class Gap { public long startOffsetMs, endOffsetMs; public string reason; }
    public class Quality
    {
        public string status = "partial", failureCode = null;
        public long lastCheckpointOffsetMs, unmatchedUp, unknownCode, overrun, focusUncertain;
        public bool crashRecovered, chatMayBeIncluded = true, layoutChangedOrUnknown = true;
        public Quality Copy() { return (Quality)MemberwiseClone(); }
    }
    public class Snapshot
    {
        public int schemaVersion = 3;
        public string recorderVersion = "0.1.3", gameId = "dota2", sessionId, startedUtc, endedUtc;
        public string altModifierPhysicalId;
        public string layoutRevision = null, keyMapVersion = "win32-set1-v1";
        public long elapsedMs, activeMs;
        public Gap[] focusGaps;
        public KeyTotal[] keys;
        public Chord[] chords;
        public long[] wheel; // vertical positive, negative magnitude, horizontal positive, negative magnitude
        public Quality quality;
    }

    internal sealed class Session
    {
        internal readonly string Id, Started;
        readonly string altModifier;
        internal Quality Quality = new Quality();
        readonly Dictionary<string, KeyTotal> totals = new Dictionary<string, KeyTotal>();
        readonly Dictionary<string, Chord> chords = new Dictionary<string, Chord>();
        readonly Dictionary<Tuple<IntPtr,string>, long> held = new Dictionary<Tuple<IntPtr,string>, long>();
        readonly List<Gap> gaps = new List<Gap>();
        readonly long[] wheel = new long[4];
        long boundary;
        string gap = "paused";
        public Session(string altModifierPhysicalId=null)
        {
            Id = Guid.NewGuid().ToString("D");
            Started = DateTime.UtcNow.ToString("o");
            altModifier = altModifierPhysicalId;
        }
        // A sealed prefix has already accounted for its outstanding holds as interrupted.
        public Session(Snapshot prefix, string missed)
        {
            Id = prefix.sessionId;
            Started = prefix.startedUtc;
            altModifier = prefix.altModifierPhysicalId;
            Quality = prefix.quality.Copy();
            foreach (var k in prefix.keys) totals.Add(k.physicalId, k.Copy());
            foreach (var c in prefix.chords) chords.Add(ChordId(c.modifiers,c.physicalId),
                new Chord { modifiers=c.modifiers, physicalId=c.physicalId, count=c.count });
            Array.Copy(prefix.wheel, wheel, 4);
            gaps.AddRange(prefix.focusGaps);
            gap = missed;
            boundary = prefix.elapsedMs;
        }
        static string ChordId(string[] mods,string key) { return String.Join("+", mods) + ":" + key; }
        static readonly HashSet<string> modifiers = new HashSet<string>(new[] {
            "key.2A","key.36","key.1D","key.E0.1D","key.38","key.E0.38","key.E0.5B","key.E0.5C" });
        internal static bool IsModifier(string key,string alt) { return modifiers.Contains(key) || (alt!=null && key==alt); }
        static void AddGap(List<Gap> list, long start, long end, string reason)
        {
            if (end <= start || reason == null) return;
            var last = list.LastOrDefault();
            if (last != null && last.reason == reason && last.endOffsetMs == start)
                start = last.startOffsetMs;
            if (last != null && start == last.startOffsetMs) list.RemoveAt(list.Count - 1);
            list.Add(new Gap { startOffsetMs=start, endOffsetMs=end, reason=reason });
        }
        public void SetGap(long ms, string reason)
        {
            if (gap == reason) return;
            AddGap(gaps, boundary, ms, gap);
            foreach (var h in held.Keys) totals[h.Item2].interruptedHolds++;
            held.Clear();
            gap = reason;
            boundary = ms;
        }
        public void Button(IntPtr device,string key,bool down,long ms)
        {
            if (gap != null) return;
            var id = Tuple.Create(device, key);
            long start;
            if (held.TryGetValue(id, out start))
            {
                var k = totals[key];
                if (down) k.repeatMakes++;
                else { held.Remove(id); k.completedHolds++; k.totalHoldMs += ms-start; }
                return;
            }
            if (!down) { Quality.unmatchedUp++; return; }
            if (!totals.ContainsKey(key)) totals.Add(key, new KeyTotal {physicalId=key});
            totals[key].downs++;
            if (!IsModifier(key,altModifier))
            {
                var mods = held.Keys.Select(h=>h.Item2).Where(m=>IsModifier(m,altModifier)).Distinct()
                    .OrderBy(m=>m,StringComparer.Ordinal).ToArray();
                if (mods.Length != 0)
                {
                    var chordId = ChordId(mods,key);
                    if (!chords.ContainsKey(chordId)) chords.Add(chordId,new Chord {modifiers=mods,physicalId=key});
                    chords[chordId].count++;
                }
            }
            held.Add(id,ms);
        }
        public void Wheel(bool horizontal, short delta)
        {
            if (gap == null) wheel[(horizontal ? 2 : 0) + (delta < 0 ? 1 : 0)] += Math.Abs((int)delta);
        }
        public Snapshot Take(long ms, bool final)
        {
            var allGaps = new List<Gap>(gaps);
            AddGap(allGaps,boundary,ms,gap);
            var ks = totals.ToDictionary(k=>k.Key,k=>k.Value.Copy());
            foreach (var h in held.Keys) ks[h.Item2].interruptedHolds++;
            var quality = Quality.Copy();
            quality.lastCheckpointOffsetMs = ms;
            long activeMs=ms-allGaps.Sum(g=>g.endOffsetMs-g.startOffsetMs);
            if (final && activeMs>0 && quality.failureCode==null && quality.focusUncertain+quality.unknownCode+quality.unmatchedUp+quality.overrun == 0
                && ks.Values.All(k=>k.interruptedHolds==0)) quality.status="complete";
            return new Snapshot {sessionId=Id,startedUtc=Started,endedUtc=final ? DateTime.UtcNow.ToString("o") : null,
                altModifierPhysicalId=altModifier,
                elapsedMs=ms,activeMs=activeMs,focusGaps=allGaps.ToArray(),
                keys=ks.Values.OrderBy(k=>k.physicalId,StringComparer.Ordinal).ToArray(),
                chords=chords.OrderBy(c=>c.Key,StringComparer.Ordinal).Select(c=>new Chord {
                    physicalId=c.Value.physicalId,modifiers=c.Value.modifiers,count=c.Value.count }).ToArray(),
                wheel=(long[])wheel.Clone(),quality=quality};
        }
    }
}
