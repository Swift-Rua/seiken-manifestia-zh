using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;

internal static class Installer
{
    private const string Payload = "SeikenZh.Payload";

    private static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        Console.WriteLine("《政剑宣言》简体中文补丁");
        var tempRoot = Path.GetFullPath(Path.GetTempPath());
        var work = Path.GetFullPath(Path.Combine(tempRoot, "SeikenZhInstaller-" + Guid.NewGuid().ToString("N")));
        int result;
        try
        {
            var arguments = GetInstallerArguments(args);
            Directory.CreateDirectory(work);
            ExtractPayload(work);
            result = RunInstaller(work, arguments);
            if (result == 0) Console.WriteLine("汉化补丁已就绪。");
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("安装失败。" + error.Message);
            result = 1;
        }

        try
        {
            if (Directory.Exists(work) &&
                string.Equals(Path.GetDirectoryName(work), tempRoot.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase) &&
                (File.GetAttributes(work) & FileAttributes.ReparsePoint) == 0)
            {
                Directory.Delete(work, true);
            }
        }
        catch (IOException error)
        {
            Console.Error.WriteLine("清理安装临时目录失败。" + error.Message);
            result = 1;
        }
        catch (UnauthorizedAccessException error)
        {
            Console.Error.WriteLine("清理安装临时目录失败。" + error.Message);
            result = 1;
        }

        if (result != 0 && !Console.IsInputRedirected)
        {
            Console.WriteLine("按回车关闭窗口。");
            Console.ReadLine();
        }
        return result;
    }

    private static List<string> GetInstallerArguments(string[] args)
    {
        var result = new List<string>();
        for (int i = 0; i < args.Length; i++)
        {
            if (string.Equals(args[i], "-InstallOnly", StringComparison.OrdinalIgnoreCase))
            {
                result.Add("-InstallOnly");
            }
            else if (string.Equals(args[i], "-GamePath", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
            {
                result.Add("-GamePath");
                result.Add(QuotePath(Path.GetFullPath(args[++i])));
            }
            else
            {
                throw new ArgumentException("可用参数为 -InstallOnly 和 -GamePath <游戏目录>。");
            }
        }
        return result;
    }

    private static string QuotePath(string path)
    {
        return "\"" + path.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + "\"";
    }

    private static void ExtractPayload(string work)
    {
        var prefix = work + Path.DirectorySeparatorChar;
        using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream(Payload))
        {
            if (source == null) throw new InvalidDataException("安装器缺少补丁文件。");
            using (var zip = new ZipArchive(source, ZipArchiveMode.Read))
            {
                foreach (var entry in zip.Entries)
                {
                    var target = Path.GetFullPath(Path.Combine(work, entry.FullName));
                    if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("安装器中的文件路径无效。");
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (var input = entry.Open())
                    using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write))
                        input.CopyTo(output);
                }
            }
        }
    }

    private static int RunInstaller(string work, List<string> arguments)
    {
        var launcher = QuotePath(Path.Combine(work, "tools", "launcher", "launch.ps1"));
        var powershell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
        var command = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File " + launcher;
        if (arguments.Count > 0) command += " " + string.Join(" ", arguments);
        var info = new ProcessStartInfo(powershell, command) { UseShellExecute = false, WorkingDirectory = work };
        using (var process = Process.Start(info))
        {
            if (process == null) throw new InvalidOperationException("无法启动补丁安装脚本。");
            process.WaitForExit();
            return process.ExitCode;
        }
    }
}
