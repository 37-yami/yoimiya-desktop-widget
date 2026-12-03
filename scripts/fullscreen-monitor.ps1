param([int]$OwnerPid)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class WidgetForeground {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder n, int c);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
}
'@
try { [void][WidgetForeground]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch {}
# Keep a process handle: a crashed parent must not leave an orphaned helper.
$ownerProcess = [System.Diagnostics.Process]::GetProcessById($OwnerPid)
while (-not $ownerProcess.HasExited) {
  $output = 'null'
  $handle = [WidgetForeground]::GetForegroundWindow()
  $foregroundPid = [uint32]0
  [void][WidgetForeground]::GetWindowThreadProcessId($handle, [ref]$foregroundPid)
  $className = New-Object System.Text.StringBuilder 256
  [void][WidgetForeground]::GetClassName($handle, $className, 256)
  if ($handle -ne [IntPtr]::Zero -and $foregroundPid -ne $OwnerPid -and
      -not [WidgetForeground]::IsIconic($handle) -and
      $className.ToString() -notin @('Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd')) {
    $rect = New-Object WidgetForeground+Rect
    if ([WidgetForeground]::GetWindowRect($handle, [ref]$rect)) {
      $output = @{ x = $rect.Left; y = $rect.Top; width = $rect.Right - $rect.Left; height = $rect.Bottom - $rect.Top } | ConvertTo-Json -Compress
    }
  }
  [Console]::Out.WriteLine($output)
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 500
}
