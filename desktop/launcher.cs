// Lia.exe: starts Ollama and tosu if present, then the Lia app window, with no console window.
// Build: csc /target:winexe /win32icon:desktop\lia.ico /out:Lia.exe /r:System.Windows.Forms.dll desktop\launcher.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

class LiaLauncher {
    static Process Run(string file, string args, string dir) {
        var info = new ProcessStartInfo(file, args) { WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true };
        return Process.Start(info);
    }

    static bool Running(string name) { return Process.GetProcessesByName(name).Length > 0; }

    [STAThread]
    static void Main() {
        string root = Path.GetDirectoryName(Application.ExecutablePath);
        try {
            if (!Running("ollama")) {
                string ollama = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Ollama", "ollama.exe");
                if (!File.Exists(ollama)) ollama = "ollama";
                var env = new ProcessStartInfo(ollama, "serve") { UseShellExecute = false, CreateNoWindow = true };
                env.EnvironmentVariables["OLLAMA_MODELS"] = Path.Combine(root, "models");
                try { Process.Start(env); } catch { }
            }
            string tosu = Path.Combine(root, "tools", "tosu", "tosu.exe");
            if (File.Exists(tosu) && !Running("tosu")) Run(tosu, "", Path.GetDirectoryName(tosu));

            string electron = Path.Combine(root, "node_modules", "electron", "dist", "electron.exe");
            if (!File.Exists(electron)) {
                MessageBox.Show("Electron is missing. Run 'npm install' in " + root + " first.", "Lia");
                return;
            }
            // Relaunch after a crash (up to 5 times); a normal Quit exits with code 0.
            for (int i = 0; i < 5; i++) {
                var p = Run(electron, "\"" + Path.Combine(root, "desktop", "main.cjs") + "\"", root);
                p.WaitForExit();
                if (p.ExitCode == 0) break;
            }
        } catch (Exception e) {
            MessageBox.Show(e.Message, "Lia could not start");
        }
    }
}
