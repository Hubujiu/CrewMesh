[CmdletBinding()]
param([switch]$Update)

$ErrorActionPreference = 'Stop'
$local = [Environment]::GetFolderPath('LocalApplicationData')
$legacyRoot = Join-Path $local 'Programs\CrewMesh'
$installRoot = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath('UserProfile')) '.crewmesh'))
$source = (Get-Item -LiteralPath $PSScriptRoot).FullName.TrimEnd('\')
$comparison = [StringComparison]::OrdinalIgnoreCase
if ($installRoot.Equals($source, $comparison) -or $installRoot.StartsWith($source + '\', $comparison)) {
    throw 'Run the installer from the extracted CrewMesh package, outside the installation directory.'
}

$required = @(
    'CrewMesh.exe',
    'CrewMeshCli.cmd',
    'CrewMesh-install.json',
    'crewmesh-launcher.cs',
    'resources\node.exe',
    'resources\app\out\team-server\cli\main.js',
    'resources\app\out\core\index.js',
    'resources\app\out\core\application.js'
)

function Confirm-Payload([string]$directory) {
    foreach ($name in $required) {
        if (-not [IO.File]::Exists((Join-Path $directory $name))) {
            throw "The CrewMesh package is incomplete (missing $name). Extract the whole package."
        }
    }
}

function New-InstallDirectory([string]$path) {
    [void][IO.Directory]::CreateDirectory($path)
    $directory = Get-Item -LiteralPath $path -Force
    if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "The installation directory is a link: $path"
    }
    return $directory.FullName
}

function Confirm-ReleaseChild([string]$path, [string]$parent) {
    $directory = Get-Item -LiteralPath $path -Force
    if (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        -not $directory.Parent.FullName.Equals($parent, $comparison)) {
        throw "Unexpected installation directory: $path"
    }
    return $directory.FullName
}

function Set-UserPath([string]$directory, [string]$legacyDirectory) {
    $environmentKey = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment', $true)
    try {
        $hasPath = $environmentKey.GetValueNames() -contains 'Path'
        $value = [string]$environmentKey.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $kind = if ($hasPath) { $environmentKey.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
        if ($kind -notin @([Microsoft.Win32.RegistryValueKind]::String, [Microsoft.Win32.RegistryValueKind]::ExpandString)) {
            throw 'The user PATH is not a string.'
        }
        $remaining = if ($value) {
            foreach ($entry in $value.Split(';')) {
                $normalized = [Environment]::ExpandEnvironmentVariables($entry.Trim().Trim('"')).TrimEnd('\', '/')
                if (-not $normalized.Equals($directory, $comparison) -and -not $normalized.Equals($legacyDirectory, $comparison)) { $entry }
            }
        }
        $updated = (@($directory) + @($remaining | Where-Object { $null -ne $_ })) -join ';'
        if ($updated.Length -gt 32767) { throw 'The user PATH is too long to add CrewMesh.' }
        if ($updated -cne $value) { $environmentKey.SetValue('Path', $updated, $kind) }
    } finally {
        $environmentKey.Dispose()
    }

    if (-not ('CrewMeshEnvironmentChange' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CrewMeshEnvironmentChange
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageTimeout(
        IntPtr window, uint message, UIntPtr wParam, string setting,
        uint flags, uint timeout, out UIntPtr result);

    public static void Notify()
    {
        UIntPtr result;
        SendMessageTimeout(new IntPtr(0xffff), 0x001a, UIntPtr.Zero, "Environment", 2, 1000, out result);
    }
}
'@
    }
    [CrewMeshEnvironmentChange]::Notify()
}

function Update-LegacyLauncher([string]$launcher) {
    $previousBin = Join-Path $legacyRoot 'bin'
    $previousLauncher = Join-Path $previousBin 'crewmesh.exe'
    if (-not [IO.File]::Exists($previousLauncher)) { return }
    try {
        $previousRoot = Confirm-ReleaseChild $legacyRoot (Split-Path -Parent $legacyRoot)
        $previousBin = Confirm-ReleaseChild $previousBin $previousRoot
        if ((Get-Item -LiteralPath $previousLauncher -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'The old CrewMesh launcher is a link.'
        }
        $pending = Join-Path $previousBin ('.launcher-' + [Guid]::NewGuid().ToString('N') + '.exe')
        try {
            [IO.File]::Copy($launcher, $pending)
            [IO.File]::Replace($pending, $previousLauncher, [NullString]::Value)
        } finally {
            if ([IO.File]::Exists($pending)) { [IO.File]::Delete($pending) }
        }
    } catch {
        Write-Warning "Could not update the previous CrewMesh launcher. Open a new terminal to use this installation. $($_.Exception.Message)"
    }
}

function Update-DaemonLogin([string]$launcher) {
    $run = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Run', $true)
    if ($null -eq $run) { return }
    try {
        $name = 'CrewMesh Machine Daemon'
        $saved = $run.GetValue($name)
        if ($saved -isnot [string]) { return }
        $release = [regex]::Escape((Join-Path $legacyRoot 'releases')) + '\\[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{16}'
        $desktop = $release + '\\CrewMesh\.exe'
        $cliPattern = '^"(?<release>' + $release + ')\\resources\\node\.exe" "\k<release>\\resources\\app\\out\\team-server\\cli\\main\.js" app daemon-login$'
        $desktopPattern = '^(?:"' + $desktop + '"|' + $desktop + ') --crewmesh-machine-daemon-on-login$'
        if ($saved -imatch $cliPattern -or $saved -imatch $desktopPattern) {
            $run.SetValue($name, ('"{0}" app daemon-login' -f $launcher), [Microsoft.Win32.RegistryValueKind]::String)
        }
    } finally {
        $run.Dispose()
    }
}

Confirm-Payload $source
$manifest = Get-Content -LiteralPath (Join-Path $source 'CrewMesh-install.json') -Raw | ConvertFrom-Json
$version = [string]$manifest.version
$build = [string]$manifest.build
if ($version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+\z' -or $build -cnotmatch '^[a-f0-9]{16}\z') {
    throw 'The CrewMesh package has an invalid installation manifest.'
}
$release = "$version-$build"

$user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$installLock = New-Object System.Threading.Mutex($false, "Local\CrewMesh.Install.$user")
$locked = $false
try {
    try { $locked = $installLock.WaitOne([TimeSpan]::FromSeconds(30)) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Another CrewMesh installation is in progress.' }

    $installRoot = New-InstallDirectory $installRoot
    $releases = New-InstallDirectory (Join-Path $installRoot 'releases')
    $bin = New-InstallDirectory (Join-Path $installRoot 'bin')
    $selection = Join-Path $bin 'current-release.txt'
    if ($Update -and [IO.File]::Exists($selection)) {
        $selected = [IO.File]::ReadAllText($selection).Trim()
        if ($selected -match '^([0-9]+\.[0-9]+\.[0-9]+)-[0-9a-f]{16}\z' -and [Version]$Matches[1] -gt [Version]$version) {
            throw 'A newer CrewMesh version is already installed.'
        }
    }
    $target = Join-Path $releases $release
    if (-not [IO.Directory]::Exists($target)) {
        $staging = New-InstallDirectory (Join-Path $releases ('.install-' + [Guid]::NewGuid().ToString('N')))
        try {
            $robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'
            & $robocopy $source $staging /E /COPY:DAT /XJ /MT:8 /R:2 /W:1 /NP /NJH /NJS /NFL /NDL
            if ($LASTEXITCODE -ge 8) { throw "Copying CrewMesh failed (robocopy exit code $LASTEXITCODE)." }
            Confirm-Payload $staging
            [IO.Directory]::Move((Confirm-ReleaseChild $staging $releases), $target)
        } finally {
            if (Test-Path -LiteralPath $staging) {
                Remove-Item -LiteralPath (Confirm-ReleaseChild $staging $releases) -Recurse -Force
            }
        }
    }
    $target = Confirm-ReleaseChild $target $releases
    Confirm-Payload $target

    Write-Host 'Preparing the CrewMesh user directory...'
    & (Join-Path $target 'resources\node.exe') (Join-Path $target 'resources\app\out\team-server\cli\main.js') app migrate-home
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare CrewMesh data. The active installation was not switched.' }

    $launcher = Join-Path $bin 'crewmesh.exe'
    $launcherSource = Join-Path $source 'crewmesh-launcher.cs'
    $launcherStamp = Join-Path $bin 'launcher-source.sha256'
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $launcherDigest = [BitConverter]::ToString($hash.ComputeHash([IO.File]::ReadAllBytes($launcherSource))).Replace('-', '') }
    finally { $hash.Dispose() }
    $hasLauncher = [IO.File]::Exists($launcher)
    if (-not $hasLauncher -or -not [IO.File]::Exists($launcherStamp) -or [IO.File]::ReadAllText($launcherStamp) -cne $launcherDigest) {
        $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
        $pendingLauncher = Join-Path $bin ('.launcher-' + [Guid]::NewGuid().ToString('N') + '.exe')
        try {
            & $compiler /nologo /target:exe "/out:$pendingLauncher" $launcherSource
            if ($LASTEXITCODE -ne 0) { throw 'Building the CrewMesh command launcher failed.' }
            if ($hasLauncher) { [IO.File]::Replace($pendingLauncher, $launcher, [NullString]::Value) }
            else { [IO.File]::Move($pendingLauncher, $launcher) }
            [IO.File]::WriteAllText($launcherStamp, $launcherDigest)
        } finally {
            if ([IO.File]::Exists($pendingLauncher)) { [IO.File]::Delete($pendingLauncher) }
        }
    }

    $hasSelection = [IO.File]::Exists($selection)
    if (-not $hasSelection -or [IO.File]::ReadAllText($selection) -cne $release) {
        $pendingSelection = Join-Path $bin ('.release-' + [Guid]::NewGuid().ToString('N'))
        try {
            [IO.File]::WriteAllText($pendingSelection, $release)
            if ($hasSelection) { [IO.File]::Replace($pendingSelection, $selection, [NullString]::Value) }
            else { [IO.File]::Move($pendingSelection, $selection) }
        } finally {
            if ([IO.File]::Exists($pendingSelection)) { [IO.File]::Delete($pendingSelection) }
        }
    }

    $desktop = Join-Path $target 'CrewMesh.exe'
    $programs = [Environment]::GetFolderPath('Programs', 'Create')
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path $programs 'CrewMesh.lnk'))
    $shortcut.TargetPath = $desktop
    $shortcut.WorkingDirectory = $target
    $shortcut.Save()

    Update-LegacyLauncher $launcher
    Update-DaemonLogin $launcher
    Set-UserPath $bin (Join-Path $legacyRoot 'bin')
    Write-Host "CrewMesh $version installed for the current user."
    Write-Host 'Open a new terminal and run crewmesh core status.'
} finally {
    if ($locked) { $installLock.ReleaseMutex() }
    $installLock.Dispose()
}
