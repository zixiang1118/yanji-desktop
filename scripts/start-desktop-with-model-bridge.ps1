param(
    [Parameter(Mandatory = $true)] [string] $AppPath,
    [Parameter(Mandatory = $true)] [string] $BridgePath
)

$bridgePort = 18423

function Test-ModelBridgePort {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $connection = $client.ConnectAsync('127.0.0.1', $bridgePort)
        return $connection.Wait(150) -and $client.Connected
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Start-ModelBridge {
    if (Test-ModelBridgePort) { return }

    $bridge = Get-Item -LiteralPath $BridgePath -ErrorAction Stop
    $node = Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
    $mutex = [System.Threading.Mutex]::new($false, "Local\YanjiModelBridge$bridgePort")
    $locked = $false
    try {
        try {
            $locked = $mutex.WaitOne(2500)
        } catch [System.Threading.AbandonedMutexException] {
            $locked = $true
        }
        if (!$locked -or (Test-ModelBridgePort)) { return }

        $bridgeProcess = Start-Process -FilePath $node.Source -ArgumentList ('"' + $bridge.Name + '"') `
            -WorkingDirectory $bridge.DirectoryName -WindowStyle Hidden -PassThru -ErrorAction Stop
        for ($attempt = 0; $attempt -lt 18; $attempt++) {
            if ($bridgeProcess.HasExited -or (Test-ModelBridgePort)) { return }
            Start-Sleep -Milliseconds 100
        }
    } finally {
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

$application = Get-Item -LiteralPath $AppPath -ErrorAction Stop
try {
    Start-ModelBridge
} catch {
    Write-Warning "Yanji model bridge could not start. $($_.Exception.Message)"
}

Start-Process -FilePath $application.FullName -WorkingDirectory $application.DirectoryName -ErrorAction Stop
