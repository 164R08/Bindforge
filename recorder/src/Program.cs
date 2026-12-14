using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace Bindforge
{
    internal static class Program
    {
        [STAThread] static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new RecorderForm(Path.Combine(Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData),"Bindforge","Recorder")));
        }
    }

    internal sealed class RecorderForm : Form
    {
        readonly string folder;
        readonly Label status=new Label {AutoSize=true,MaximumSize=new Size(540,0)};
        readonly CheckBox consent=new CheckBox {AutoSize=true,Text="Контролируемая тренировка. Перед чатом включу паузу."};
        readonly Button pick=new Button {Text="Выбрать dota2.exe",AutoSize=true};
        readonly ComboBox alt=new ComboBox {DropDownStyle=ComboBoxStyle.DropDownList,Width=325,
            AccessibleName="Alt Modifier в Dota 2",MaxDropDownItems=14,IntegralHeight=true};
        readonly Button start=new Button {Text="Start"}, pause=new Button {Text="Pause"};
        readonly Button resume=new Button {Text="Resume"}, stop=new Button {Text="Stop"};
        readonly Timer timer=new Timer { Interval=100 };
        Capture capture;
        Store store;
        string target,notice;
        long lastSave;
        bool busy;
        internal RecorderForm(string directory)
        {
            folder=directory;
            Text="Bindforge Recorder · Dota 2";
            ClientSize=new Size(570,243);
            FormBorderStyle=FormBorderStyle.FixedDialog;
            MaximizeBox=false;
            var panel=new FlowLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(8),FlowDirection=FlowDirection.TopDown,WrapContents=false};
            var buttons=new FlowLayoutPanel {AutoSize=true,WrapContents=false};
            buttons.Controls.AddRange(new Control[]{start,pause,resume,stop});
            alt.Items.Add(new Choice(null,"Не указан"));
            foreach(var option in Choices()) alt.Items.Add(option);
            alt.SelectedIndex=0;
            panel.Controls.AddRange(new Control[]{pick,new Label {AutoSize=true,Text="Alt Modifier в Dota 2 (физическая клавиша или кнопка мыши)"},alt,
                consent,buttons,status,new Label {AutoSize=true,Text="Сессии: "+folder}});
            Controls.Add(panel);
            pick.Click+=delegate {
                using(var dialog=new OpenFileDialog { Filter="Dota 2|dota2.exe",CheckFileExists=true })
                    if(dialog.ShowDialog(this)==DialogResult.OK && String.Equals(Path.GetFileName(dialog.FileName),"dota2.exe",StringComparison.OrdinalIgnoreCase))
                    { target=Path.GetFullPath(dialog.FileName); pick.Text="dota2.exe выбран"; }
                UpdateState();
            };
            consent.CheckedChanged+=delegate { UpdateState(); };
            start.Click+=delegate { Begin(); };
            pause.Click+=delegate { capture.Pause("paused"); UpdateState(); };
            resume.Click+=delegate { capture.Arm(); UpdateState(); };
            stop.Click+=delegate { Finish(); };
            Shown+=delegate { if (Directory.Exists(folder)) OpenStore(); timer.Start(); UpdateState(); };
            timer.Tick+=delegate {
                if(capture==null || busy) return;
                capture.Tick();
                if(capture.Fault==null && capture.Ms-lastSave>=30000)
                {
                    try { store.Save(capture.Checkpoint(),false); lastSave=capture.Ms; }
                    catch(Exception) { capture.Fail("CHECKPOINT_WRITE"); }
                }
                UpdateState();
            };
            FormClosing+=delegate(object sender,FormClosingEventArgs e) {
                if (busy || (capture!=null && !Finish())) {e.Cancel=true; return;}
                timer.Stop();
                if(store!=null) store.Dispose();
            };
            UpdateState();
        }
        sealed class Choice
        {
            public readonly string Id;
            readonly string label;
            public Choice(string id,string name) { Id=id; label=name; }
            public override string ToString() { return Id!=null && label!=null ? label+"  ·  "+Id : label ?? Id; }
        }
        // A fixed picker avoids listening for input outside an active training session.
        static IEnumerable<Choice> Choices()
        {
            var names=new Dictionary<string,string> {
                {"key.3A","Caps Lock"},{"key.39","Пробел"},{"key.38","Левый Alt"},{"key.E0.38","Правый Alt"},
                {"mouse.button4","Кнопка мыши 4"},{"mouse.button5","Кнопка мыши 5"},
                {"mouse.button1","ЛКМ"},{"mouse.button2","ПКМ"},{"mouse.button3","СКМ"},
                {"key.1D","Левый Ctrl"},{"key.E0.1D","Правый Ctrl"},{"key.2A","Левый Shift"},{"key.36","Правый Shift"},
                {"key.E0.5B","Левая Win"},{"key.E0.5C","Правая Win"},{"key.01","Esc"},{"key.0E","Backspace"},
                {"key.0F","Tab"},{"key.1C","Enter"},{"key.E0.1C","Num Enter"},{"key.45","Num Lock"},
                {"key.46","Scroll Lock"},{"key.E0.37","Print Screen"},{"key.E1.45","Pause"},{"key.E0.35","Num /"},
                {"key.37","Num *"},{"key.E0.47","Home"},{"key.E0.48","↑"},{"key.E0.49","Page Up"},
                {"key.E0.4B","←"},{"key.E0.4D","→"},{"key.E0.4F","End"},{"key.E0.50","↓"},
                {"key.E0.51","Page Down"},{"key.E0.52","Insert"},{"key.E0.53","Delete"},{"key.E0.5D","Menu"}
            };
            foreach(var row in new Dictionary<int,string> {
                {2,"1234567890-="},{0x10,"QWERTYUIOP[]"},{0x1E,"ASDFGHJKL;'`"},{0x2B,"\\ZXCVBNM,./"},{0x47,"789-456+1230."}})
                for(int i=0;i<row.Value.Length;i++)
                    names.Add("key."+(row.Key+i).ToString("X2"),(row.Key==0x47 ? "Num " : "")+row.Value[i]);
            for(int i=1;i<=12;i++) names.Add("key."+((i<=10 ? 0x3A : 0x4C)+i).ToString("X2"),"F"+i);
            foreach(var item in names) yield return new Choice(item.Key,item.Value);
            foreach(var prefix in new[]{"key.","key.E0.","key.E1."})
                for(int code=1;code<=0x7F;code++) {
                    string id=prefix+code.ToString("X2");
                    if(!names.ContainsKey(id)) yield return new Choice(id,null);
                }
        }
        bool OpenStore()
        {
            if(store!=null) return true;
            try
            {
                store=new Store(folder);
                foreach(string id in store.Unfinished())
                {
                    var recovered=store.Recover(id);
                    if(recovered==null && File.Exists(Path.Combine(folder,id+".json"))) continue;
                    if(recovered==null)
                    {
                        if(MessageBox.Show(this,"Целый снимок отсутствует. Удалить повреждённый остаток "+id+"?",
                            Text,MessageBoxButtons.YesNo)==DialogResult.Yes) store.Discard(id);
                        continue;
                    }
                    var answer=MessageBox.Show(this,"Восстановить "+id+" до "+recovered.elapsedMs+" мс?\nДа — сохранить, Нет — удалить, Отмена — оставить до следующего запуска.",
                        Text,MessageBoxButtons.YesNoCancel);
                    if(answer==DialogResult.Yes) store.KeepRecovered(recovered);
                    if(answer==DialogResult.No) store.Discard(id);
                }
                return true;
            }
            catch(Exception)
            {
                if(store!=null) store.Dispose();
                store=null;
                notice="Каталог недоступен, занят или восстановление не удалось.";
                UpdateState();
                return false;
            }
        }
        void Begin()
        {
            if(!consent.Checked || target==null || !OpenStore()) return;
            capture=new Capture(Handle,target,altModifier:((Choice)alt.SelectedItem).Id);
            try { store.Save(capture.Checkpoint(),false); capture.Arm(); lastSave=0; }
            catch(Exception) { capture.Fail("START_WRITE"); }
            UpdateState();
        }
        bool Finish()
        {
            busy=true;
            try
            {
                var result=capture.Finish();
                string warning=result.activeMs==0 ? "Подтверждённое время записи — 0 мс ("+result.quality.failureCode+").\n" : "";
                var answer=MessageBox.Show(this,warning+"Сохранить итоговый JSON? «Нет» удалит данные этой сессии.",
                    Text,MessageBoxButtons.YesNoCancel);
                if(answer==DialogResult.Cancel) return false;
                if(answer==DialogResult.Yes) store.Save(result,true);
                else store.Discard(capture.Id);
                notice=answer==DialogResult.Yes ? "Сохранено: "+capture.Id+".json" : "Сессия удалена";
                capture.Dispose();
                capture=null;
                return true;
            }
            catch(Exception) { capture.Fail("FINAL_WRITE"); return false; }
            finally { busy=false; UpdateState(); }
        }
        void UpdateState()
        {
            string state=capture==null ? "Stopped" : capture.State;
            pick.Enabled=consent.Enabled=alt.Enabled=capture==null;
            start.Enabled=capture==null && target!=null && consent.Checked;
            pause.Enabled=capture!=null && state!="Paused";
            resume.Enabled=capture!=null && state=="Paused" && capture.Fault==null;
            stop.Enabled=capture!=null;
            string detail=capture==null ? notice : capture.Fault;
            if(state=="Armed")
            {
                switch(capture.ArmStep)
                {
                    case "game": detail="Перейдите в выбранную Dota 2."; break;
                    case "releaseShift": detail="Отпустите левый Shift перед новым нажатием."; break;
                    case "pressShift": detail="Нажмите левый Shift примерно на секунду."; break;
                    case "releaseAll": detail="Отпустите все клавиши и кнопки мыши."; break;
                    default: detail="Подготовка. Не нажимайте кнопки ещё "+capture.NeutralRemainingMs+" мс."; break;
                }
                detail+=" Осталось "+((capture.ArmRemainingMs+999)/1000)+" с.";
            }
            if(state=="Paused" && capture.Fault==null)
                detail=PauseDescription(capture.PauseCode)+" Подтверждено "+capture.ConfirmedMs+" мс.";
            if(state=="Recording")
                detail=capture.ConfirmedMs==0 ? "Ожидаю подтверждения первого интервала." :
                    "Подтверждено "+capture.ConfirmedMs+" мс.";
            string message=state+"  "+detail;
            if(status.Text!=message) {status.Text=message; Text="Bindforge Recorder 0.1.3 · "+state;}
        }
        static string PauseDescription(string code)
        {
            switch(code)
            {
                case null: return "Для продолжения нажмите Resume.";
                case "NO_GAME_FOREGROUND": return "Dota 2 не получила фокус (NO_GAME_FOREGROUND).";
                case "SHIFT_NOT_SEEN": return "Новое нажатие левого Shift не обнаружено (SHIFT_NOT_SEEN).";
                case "NEUTRAL_TIMEOUT": return "Клавиши и кнопки не оставались отпущенными 750 мс (NEUTRAL_TIMEOUT).";
                case "FOREGROUND_CHANGED": return "Игра потеряла подтверждённый фокус (FOREGROUND_CHANGED).";
                case "GAME_IDENTITY": return "Активное окно не совпало с выбранной Dota 2 (GAME_IDENTITY).";
                default: return "Контекст записи не подтверждён ("+code+").";
            }
        }
        protected override void WndProc(ref Message m)
        {
            if(capture!=null)
            {
                if(m.Msg==Native.Input) capture.Raw(m.LParam,Native.GetMessageTime());
                if(m.Msg==Native.DeviceChange) capture.DeviceChanged(m.WParam.ToInt64()==1);
                if((m.Msg==0x2B1 || m.Msg==0x218) && capture.State!="Paused")
                    capture.Pause("unknown","SESSION_CHANGED");
            }
            base.WndProc(ref m);
        }
    }
}
