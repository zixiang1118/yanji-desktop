$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

function Write-Result($value) {
    [Console]::Write((ConvertTo-Json -InputObject $value -Compress -Depth 6))
}
function Integer($value) {
    if (($value -isnot [int] -and $value -isnot [long]) -or $value -lt [int]::MinValue -or $value -gt [int]::MaxValue) {
        throw 'Expected an integer.'
    }
    return [int]$value
}
function Check-Point([int]$x, [int]$y, $screens) {
    foreach ($screen in $screens) { if ($screen.Bounds.Contains($x,$y)) { return } }
    throw 'No monitor contains this point.'
}
function Check-Control($element) {
    if (!$element) { throw 'Windows could not identify the input target.' }
    $automationProcess = $element.Current.ProcessId
    if ($automationProcess -gt 0) {
        $name = [Diagnostics.Process]::GetProcessById($automationProcess).ProcessName
        if ($name -in @('consent','LogonUI','CredentialUIBroker')) { throw 'Windows protects this input target.' }
    }
    if ($element.Current.IsPassword) { throw 'Windows identifies the target as a password field. Complete this input manually.' }
}

try {
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'desktop-input.cs'))) -ReferencedAssemblies System.Drawing,System.Windows.Forms
    [YanjiDesktopInput]::RequireInteractiveDesktop()
    [YanjiDesktopInput]::UsePhysicalPixels()
    $screens = [System.Windows.Forms.Screen]::AllScreens
    $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    if (!$screens.Count -or $bounds.Width -le 0 -or $bounds.Height -le 0) { throw 'No active monitor.' }
    if ($request.action -eq 'screen') {
        $bitmap = [YanjiDesktopInput]::Capture($bounds,$screens,2304)
        try { $encoded = [YanjiDesktopInput]::Encode($bitmap) } finally { $bitmap.Dispose() }
        $monitors = @(
            foreach ($screen in $screens) {
                $r = $screen.Bounds
                @{ left=$r.Left; top=$r.Top; width=$r.Width; height=$r.Height; primary=$screen.Primary }
            }
        )
        Write-Result @{ left=$bounds.Left; top=$bounds.Top; width=$bounds.Width; height=$bounds.Height
            monitors=$monitors; imageWidth=$encoded.Width; imageHeight=$encoded.Height
            image=@{ mimeType='image/png'; data=$encoded.Data } }
        exit 0
    }

    Add-Type -AssemblyName WindowsBase,UIAutomationTypes,UIAutomationClient
    if ($request.action -in @('move','click','scroll','drag')) {
        $x = Integer $request.x
        $y = Integer $request.y
        Check-Point $x $y $screens
        $move = [YanjiDesktopInput]::Move($bounds,$x,$y)
        $button = if ($null -eq $request.button) {'left'} else {$request.button}
        if ($request.action -ne 'move') {
            Check-Control ([System.Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($x,$y)))
        }
        switch ($request.action) {
            'move' { $events = @($move) }
            'click' {
                $count = if ($null -eq $request.count) {1} else {Integer $request.count}
                $events = [YanjiDesktopInput]::Click($move,$button,$count)
            }
            'scroll' { $events = [YanjiDesktopInput]::Scroll($move,(Integer $request.steps)) }
            'drag' {
                $endX = Integer $request.toX
                $endY = Integer $request.toY
                Check-Point $endX $endY $screens
                Check-Control ([System.Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($endX,$endY)))
                $events = [YanjiDesktopInput]::Drag($bounds,$x,$y,$endX,$endY,$button)
            }
        }
    } elseif ($request.action -in @('text','shortcut')) {
        if ($request.action -eq 'text' -and $request.text -is [string]) {
            $events = [YanjiDesktopInput]::TextEvents($request.text)
        } elseif ($request.action -eq 'shortcut' -and $request.keys -is [string]) {
            $events = [YanjiDesktopInput]::Shortcut($request.keys)
        } else { throw 'Expected a text or shortcut string.' }
        Check-Control ([System.Windows.Automation.AutomationElement]::FocusedElement)
    } else { throw 'Unknown desktop action.' }
    [YanjiDesktopInput]::Send($events)
    Write-Result @{performed=$true}
} catch {
    Write-Result @{error=$_.Exception.GetBaseException().Message}
    exit 1
}
