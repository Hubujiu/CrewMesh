using System;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

internal static class CrewMeshLauncher
{
    private static int Main(string[] args)
    {
        try
        {
            string bin = LauncherDirectory();
            string release;
            using (var selection = File.Open(Path.Combine(bin, "current-release.txt"), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
            using (var reader = new StreamReader(selection))
                release = reader.ReadToEnd().Trim();
            if (!Regex.IsMatch(release, @"\A[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{16}\z"))
                throw new InvalidDataException("The selected CrewMesh release is invalid.");

            string resources = Path.GetFullPath(Path.Combine(bin, "..", "releases", release, "resources"));
            string executable = Path.Combine(resources, "node.exe");
            string entry = Path.Combine(resources, @"app\out\team-server\cli\main.js");
            var command = new StringBuilder(QuoteArgument(executable)).Append(' ').Append(QuoteArgument(entry));
            foreach (string arg in args)
                command.Append(' ').Append(QuoteArgument(arg));

            // The child shares this console and handles Ctrl+C itself.
            Console.CancelKeyPress += (sender, eventArgs) => eventArgs.Cancel = true;
            return Run(executable, command);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("CrewMesh: {0}", error.Message);
            return 1;
        }
    }

    private static string LauncherDirectory()
    {
        string bin = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
        string previous = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\CrewMesh\bin");
        if (String.Equals(bin, previous, StringComparison.OrdinalIgnoreCase))
        {
            string current = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), @".crewmesh\bin");
            if (File.Exists(Path.Combine(current, "current-release.txt"))) return current;
        }
        return bin;
    }

    private static int Run(string executable, StringBuilder command)
    {
        using (var input = InheritableStandardHandle(-10))
        using (var output = InheritableStandardHandle(-11))
        using (var error = InheritableStandardHandle(-12))
        using (var child = Start(executable, command, input, output, error))
        {
            uint exitCode;
            if (WaitForSingleObject(child, uint.MaxValue) != 0 || !GetExitCodeProcess(child, out exitCode))
                throw new Win32Exception();
            return unchecked((int)exitCode);
        }
    }

    private static SafeFileHandle InheritableStandardHandle(int id)
    {
        var handle = GetStdHandle(id);
        if (handle == IntPtr.Zero || handle == new IntPtr(-1)) return new SafeFileHandle(IntPtr.Zero, false);
        var current = GetCurrentProcess();
        SafeFileHandle copy;
        if (!DuplicateHandle(current, handle, current, out copy, 0, true, 2)) throw new Win32Exception();
        return copy;
    }

    private static SafeFileHandle Start(string executable, StringBuilder command, SafeFileHandle input, SafeFileHandle output, SafeFileHandle error)
    {
        // Keep inherited shell pipe handles out of detached workers while preserving terminal I/O for the CLI.
        var handles = new[] { input, output, error }.Where(handle => !handle.IsInvalid).Select(handle => handle.DangerousGetHandle()).ToArray();
        var startup = new StartupInfoEx();
        startup.Info.Size = Marshal.SizeOf(typeof(StartupInfoEx));
        startup.Info.Flags = 0x100;
        startup.Info.Input = input.DangerousGetHandle();
        startup.Info.Output = output.DangerousGetHandle();
        startup.Info.Error = error.DangerousGetHandle();
        IntPtr bytes = IntPtr.Zero, attributes = IntPtr.Zero, list = IntPtr.Zero;
        bool initialized = false;
        try
        {
            if (handles.Length > 0)
            {
                InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref bytes);
                if (bytes == IntPtr.Zero) throw new Win32Exception();
                attributes = Marshal.AllocHGlobal(bytes);
                if (!InitializeProcThreadAttributeList(attributes, 1, 0, ref bytes)) throw new Win32Exception();
                initialized = true;
                int size = handles.Length * IntPtr.Size;
                list = Marshal.AllocHGlobal(size);
                Marshal.Copy(handles, 0, list, handles.Length);
                if (!UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x20002), list, new IntPtr(size), IntPtr.Zero, IntPtr.Zero))
                    throw new Win32Exception();
                startup.Attributes = attributes;
            }
            ProcessInformation child;
            if (!CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, handles.Length > 0, 0x80000,
                IntPtr.Zero, null, ref startup, out child)) throw new Win32Exception();
            using (var thread = new SafeFileHandle(child.Thread, true)) { }
            return new SafeFileHandle(child.Process, true);
        }
        finally
        {
            if (initialized) DeleteProcThreadAttributeList(attributes);
            Marshal.FreeHGlobal(list);
            Marshal.FreeHGlobal(attributes);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public int Size;
        public IntPtr Reserved, Desktop, Title;
        public int X, Y, Width, Height, Columns, Rows, Fill, Flags;
        public short ShowWindow, ReservedSize;
        public IntPtr ReservedData, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx
    {
        public StartupInfo Info;
        public IntPtr Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Process, Thread;
        public int ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int id);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DuplicateHandle(IntPtr source, IntPtr handle, IntPtr target, out SafeFileHandle copy, uint access, bool inherit, uint options);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returnSize);
    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string executable, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes,
        bool inherit, uint flags, IntPtr environment, string folder, ref StartupInfoEx startup, out ProcessInformation process);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(SafeFileHandle process, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(SafeFileHandle process, out uint exitCode);

    private static string QuoteArgument(string value)
    {
        var quoted = new StringBuilder().Append('"');
        int slashes = 0;
        foreach (char character in value)
        {
            if (character == '\\')
            {
                slashes++;
                continue;
            }
            quoted.Append('\\', character == '"' ? 2 * slashes + 1 : slashes);
            quoted.Append(character);
            slashes = 0;
        }
        return quoted.Append('\\', 2 * slashes).Append('"').ToString();
    }
}
