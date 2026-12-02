$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$lock = $null
try {
    Add-Type -Path (Join-Path $PSScriptRoot 'command-job.cs')
    [YanjiCommandJob]::Bind()
    $plan = [Console]::In.ReadToEnd() | ConvertFrom-Json
    foreach ($file in @($plan.cwd,$plan.file)) {
        if ($file -and [IO.DriveInfo]::new([IO.Path]::GetPathRoot($file)).DriveType -notin @('Fixed','Removable','Ram')) {
            throw 'Only local drives are available.'
        }
    }
    Set-Location -LiteralPath $plan.cwd
    [Environment]::CurrentDirectory = $plan.cwd
    switch ($plan.task) {
        'location' { (Get-Location).Path }
        'list' { Get-ChildItem -LiteralPath $plan.file | Select-Object -First 300 Name,Length,LastWriteTime | Format-Table -AutoSize | Out-String -Width 200 }
        'read' {
            $reader = [IO.File]::OpenText($plan.file)
            try { $buffer = New-Object char[] 65536; $n=$reader.ReadBlock($buffer,0,$buffer.Length); [Console]::Write($buffer,0,$n) }
            finally { $reader.Dispose() }
        }
        'csv_summary' {
            if ((Get-Item -LiteralPath $plan.file).Length -gt 32MB) { throw 'CSV larger than 32 MiB.' }
            $columns=@();$count=0
            Import-Csv -LiteralPath $plan.file -Encoding UTF8 | ForEach-Object {
                if ($count -eq 0) {$columns=@($_.PSObject.Properties.Name)}
                $count++
            }
            @{rows=$count;columns=$columns} | ConvertTo-Json -Compress
        }
        'versions' {
            [ordered]@{PowerShell=$PSVersionTable.PSVersion.ToString();Windows=[Environment]::OSVersion.VersionString} | ConvertTo-Json -Compress
        }
        'date' {
            if ($plan.format) { Get-Date -Format ([string]$plan.format) }
            else { Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz' }
        }
        'script' {
            # Bind the byte identity approved by the host to the actual file
            # opened by the interpreter; deny write/delete sharing until exit.
            $lock=[IO.File]::Open($plan.file,'Open','Read','Read')
            $sha=[Security.Cryptography.SHA256]::Create()
            try {$actual=[BitConverter]::ToString($sha.ComputeHash($lock)).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
            if ($actual -ne $plan.digest) {throw 'The approved script changed before execution.'}
            $exe=if ($plan.engine -eq 'python') {'python.exe'} elseif ($plan.engine -eq 'Rscript') {'Rscript.exe'} elseif ($plan.engine -eq 'node') {'node.exe'} else {throw 'Unknown interpreter.'}
            $program=$null;$prefix=@()
            if($plan.engine -eq 'python'){
                $env:PYTHONIOENCODING='utf-8';$env:PYTHONUTF8='1'
                foreach($envName in @('.venv','venv')){
                    $virtual=Join-Path $plan.cwd $envName
                    $candidate=Join-Path $virtual 'Scripts/python.exe'
                    if([IO.File]::Exists((Join-Path $virtual 'pyvenv.cfg')) -and [IO.File]::Exists($candidate)){$program=$candidate;break}
                }
            }
            if(!$program){
                $application=Get-Command $exe -CommandType Application -All -ErrorAction SilentlyContinue |
                    Where-Object {$_.Source -notmatch '\\Microsoft\\WindowsApps\\'} | Select-Object -First 1
                if($application){$program=$application.Source}
            }
            if(!$program -and $plan.engine -eq 'python'){
                $launcher=Join-Path $env:SystemRoot 'py.exe'
                if([IO.File]::Exists($launcher)){$program=$launcher;$prefix=@('-3')}
            }
            if(!$program -and $plan.engine -eq 'Rscript'){
                $rdir=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'R'
                if([IO.Directory]::Exists($rdir)){
                    $program=Get-ChildItem -LiteralPath $rdir -Directory | Sort-Object Name -Descending |
                        ForEach-Object {Join-Path $_.FullName 'bin/Rscript.exe'} | Where-Object {[IO.File]::Exists($_)} | Select-Object -First 1
                }
            }
            if(!$program){throw ('No installed interpreter found: '+$exe)}
            & $program @prefix $plan.file
            exit $LASTEXITCODE
        }
        'exact' {
            # The host checked the current grant or obtained approval for this command.
            & ([ScriptBlock]::Create([string]$plan.command))
            if ($null -ne $LASTEXITCODE) {exit $LASTEXITCODE}
        }
        default {throw 'Unknown local command task.'}
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $lock) {$lock.Dispose()}
}
