$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object Text.UTF8Encoding($false)
[Console]::InputEncoding=$utf8
[Console]::OutputEncoding=$utf8
function Send-Result($value) { [Console]::Write((ConvertTo-Json -InputObject $value -Compress -Depth 9)) }
function Load-Catalog {
    $catalog=@{}
    $root=[Environment]::GetFolderPath('ProgramFiles')
    $x86=[Environment]::GetFolderPath('ProgramFilesX86')
    foreach($pair in @(@('notepad','notepad.exe'),@('word','WINWORD.EXE'),@('excel','EXCEL.EXE'),@('powerpoint','POWERPNT.EXE'))) {
        $id,$exe=$pair
        $file=$null
        if($id -eq 'notepad') {$file=Join-Path ([Environment]::SystemDirectory) $exe}
        else {
            foreach($entry in @("HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$exe","HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\$exe")){
                if(Test-Path -LiteralPath $entry) {
                    $candidate=(Get-Item -LiteralPath $entry).GetValue('')
                    if($candidate -and ([string]$candidate).Trim('"') -match '^[A-Za-z]:\\') {
                        $resolved=[IO.Path]::GetFullPath(([string]$candidate).Trim('"'))
                        if(($resolved.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -or $resolved.StartsWith($x86+'\',[StringComparison]::OrdinalIgnoreCase)) -and
                            [IO.Path]::GetFileName($resolved) -ieq $exe){$file=$resolved;break}
                    }
                }
            }
        }
        if($file -and [IO.File]::Exists($file)){$catalog[$id]=$file}
    }
    return $catalog
}
function Start-MenuItems {
    $shell=New-Object -ComObject Shell.Application
    $folder=$shell.Namespace('shell:AppsFolder')
    if($null -eq $folder){throw 'Windows could not list its registered applications.'}
    foreach($item in $folder.Items()){if($item.Path -and $item.Name){$item}}
}
function Find-StartApp([string]$appId) {
    foreach($item in Start-MenuItems){if(('start:'+$item.Path) -ieq $appId){return $item}}
    throw 'Application is no longer registered in the Start menu.'
}
function App-Identity([int]$processId,$catalog,$request) {
    if($processId -le 0 -or $processId -eq [int]$request.ownerPid){return $null}
    try {
        $proc=Get-Process -Id $processId -ErrorAction Stop
        if($proc.SessionId -ne (Get-Process -Id $PID).SessionId){return $null}
        $p=$proc.Path
        if(!$p){return $null}
        $id=$null
        foreach($appId in $catalog.Keys){if($catalog[$appId] -ieq $p){$id=$appId;break}}
        if(!$id -and $p -match '^([a-z]:)\\Program Files\\WindowsApps\\Microsoft\.WindowsNotepad_[^\\]+__8wekyb3d8bbwe\\Notepad\\Notepad\.exe$'){$id='notepad'}
        if(!$id -and $request.fullAccess -eq $true -and $proc.ProcessName -notin @('CredentialUIBroker','LogonUI','consent')){
            $id='process:'+$processId
        }
        if(!$id -or ![YanjiWindow]::IsUnelevated($processId)){return $null}
        return @{appId=$id;appName=$proc.ProcessName;started=$proc.StartTime.ToUniversalTime().Ticks.ToString();exe=$p}
    } catch {return $null}
}
function Control-Type($element) { return ($element.Current.ControlType.ProgrammaticName -replace '^ControlType\.','') }
function Protected-Control($element) {
    try {
        if($element.Current.IsPassword){return $true}
        $id=$element.Current.AutomationId
        return [string]$id -match '(password|passwd|credential|pincode|securitycode|signintoken)'
    } catch {return $true}
}
function Runtime-Id($element) {return [string]::Join('.',($element.GetRuntimeId()))}
function Foreground($h) {
    if(![YanjiWindow]::IsWindow($h) -or [YanjiWindow]::GetForegroundWindow() -ne $h -or [YanjiWindow]::IsIconic($h)){throw 'Selected window lost focus. Bring it forward before continuing.'}
}
function Office-App($appId,$h) {
    $prog=@{word='Word.Application';excel='Excel.Application';powerpoint='PowerPoint.Application'}[$appId]
    if(!$prog){throw 'No Office adapter for this window.'}
    $class=@{word='_WwG';excel='EXCEL7';powerpoint='paneClassDC'}[$appId]
    $view=[YanjiWindow]::OfficeView($h,$class)
    try {
        if($view){$office=$view.Application}else{$office=[Runtime.InteropServices.Marshal]::GetActiveObject($prog)}
        $hw=if($appId -eq 'word') {[long]$office.ActiveWindow.Hwnd} else {[long]$office.Hwnd}
        if($h.ToInt64() -ne $hw){throw 'The active Office window differs from the selected window.'}
        return $office
    } finally {if($view){[void][Runtime.InteropServices.Marshal]::ReleaseComObject($view)}}
}
function Verify-Package([string]$file,$markers) {
    Add-Type -AssemblyName System.IO.Compression
    $stream=[IO.File]::Open($file,'Open','Read','ReadWrite,Delete')
    try {
        $archive=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
        try {
            $entry=$archive.GetEntry('word/document.xml')
            if(!$entry -or $entry.Length -gt 32MB){throw 'Cannot verify this Word package.'}
            $xml=[Xml.XmlDocument]::new();$xml.XmlResolver=$null
            $inputStream=$entry.Open();try {$xml.Load($inputStream)} finally {$inputStream.Dispose()}
            foreach($marker in $markers){
                $found=@($xml.SelectNodes("//*[local-name()='docPr']") | Where-Object {$_.GetAttribute('descr') -eq $marker})
                if($found.Count -ne 1){throw 'Saved Word package does not contain the expected image marker.'}
            }
        } finally {$archive.Dispose()}
    } finally {$stream.Dispose()}
}
function Trusted-Element($element,$h,[int]$processId) {
    $walk=[Windows.Automation.TreeWalker]::RawViewWalker
    for($i=0;$null -ne $element -and $i -lt 90;$i++){
        if($element.Current.ProcessId -ne $processId -or (Protected-Control $element)){return $false}
        if($element.Current.NativeWindowHandle -eq $h.ToInt64()){return $true}
        $element=$walk.GetParent($element)
    }
    return $false
}
function Descendants($root,[int]$processId,[int]$limit) {
    $walk=[Windows.Automation.TreeWalker]::ControlViewWalker
    $queue=New-Object 'Collections.Generic.Queue[object]'
    $queue.Enqueue($root)
    $items=New-Object 'Collections.Generic.List[object]'
    $seen=0;$blocked=$false;$truncated=$false
    while($queue.Count -gt 0 -and $seen -lt $limit){
        $current=$queue.Dequeue();$seen++
        if($current.Current.ProcessId -ne $processId -or (Protected-Control $current)){$blocked=$true;continue}
        $items.Add($current)
        $child=$walk.GetFirstChild($current)
        while($null -ne $child) {
            if($queue.Count+$seen -ge $limit){$truncated=$true;break}
            $queue.Enqueue($child);$child=$walk.GetNextSibling($child)
        }
    }
    return @{items=$items;truncated=($truncated -or $queue.Count -gt 0);protected=$blocked}
}
function Invoke-Action($request) {
    $catalog=Load-Catalog
    if($request.action -eq 'apps'){
        $names=@{word='Microsoft Word';excel='Microsoft Excel';powerpoint='Microsoft PowerPoint';notepad='Windows Notepad'}
        $rows=@($catalog.Keys | Sort-Object | ForEach-Object {@{appId=$_;name=$names[$_]}})
        if($request.fullAccess -eq $true){
            $rows+=@(foreach($item in Start-MenuItems){@{appId='start:'+$item.Path;name=$item.Name}})
        }
        if($request.query){
            $query=[string]$request.query
            $rows=@($rows | Where-Object {$_.name.IndexOf($query,[StringComparison]::OrdinalIgnoreCase) -ge 0 -or $_.appId.IndexOf($query,[StringComparison]::OrdinalIgnoreCase) -ge 0})
        }
        return @{apps=@($rows | Select-Object -First 150);truncated=$rows.Count -gt 150}
    }
    if($request.action -eq 'launch'){
        $appId=[string]$request.appId
        if($request.fullAccess -eq $true -and $appId.StartsWith('start:')){
            $item=Find-StartApp $appId
            $item.InvokeVerb()
            return @{launched=$true;appId=$appId}
        }
        if(!$catalog.ContainsKey($appId)){throw 'Application is not installed.'}
        $start=New-Object Diagnostics.ProcessStartInfo
        $start.FileName=$catalog[$appId];$start.UseShellExecute=$false
        $p=[Diagnostics.Process]::Start($start)
        return @{launched=$true;appId=$appId}
    }
    Add-Type -AssemblyName System.Drawing,WindowsBase,UIAutomationClient,UIAutomationTypes
    Add-Type -Path (Join-Path $PSScriptRoot 'windows-api.cs') -ReferencedAssemblies 'System.Drawing.dll'
    [void][YanjiWindow]::SetProcessDPIAware()
    if($request.action -eq 'windows'){
        $rows=New-Object 'Collections.Generic.List[object]'
        $startId=$null;$startExe=$null
        if($request.fullAccess -eq $true -and ([string]$request.appId).StartsWith('start:')){
            $item=Find-StartApp $request.appId
            $startId=[string]$item.ExtendedProperty('System.AppUserModel.ID')
            $startExe=[string]$item.ExtendedProperty('System.Link.TargetParsingPath')
        }
        foreach($hw in [YanjiWindow]::Windows()){
            $title=[YanjiWindow]::Title($hw)
            if(!$title -or ($request.fullAccess -ne $true -and [YanjiWindow]::Class($hw) -eq '#32770') -or ($request.title -and $title.IndexOf([string]$request.title,[StringComparison]::OrdinalIgnoreCase) -lt 0)){continue}
            $processId=[YanjiWindow]::Pid($hw);$app=App-Identity $processId $catalog $request
            if($null -eq $app){continue}
            if($request.appId -and $request.appId -ne $app.appId -and $startExe -ine $app.exe -and (!$startId -or ![YanjiWindow]::MatchesAppId($hw,$startId))){continue}
            $rows.Add(@{handle=$hw.ToInt64().ToString();pid=$processId;appId=$app.appId;appName=$app.appName;started=$app.started;title=$title})
        }
        return @{windows=$rows.ToArray()}
    }
    $target=$request.target
    $h=[IntPtr]::new([long]$target.handle);$processId=[YanjiWindow]::Pid($h)
    $app=App-Identity $processId $catalog $request
    if(!$app -or $processId -ne [int]$target.pid -or $app.started -ne $target.started -or $app.appId -ne $target.appId -or ![YanjiWindow]::IsWindowVisible($h) -or ($request.fullAccess -ne $true -and [YanjiWindow]::Class($h) -eq '#32770')){
        throw 'Window is unavailable. Select it again.'
    }
    if($request.action -eq 'attach'){
        if([YanjiWindow]::IsIconic($h)){[void][YanjiWindow]::ShowWindowAsync($h,9)}
        if([YanjiWindow]::GetForegroundWindow() -ne $h){[void][YanjiWindow]::SetForegroundWindow($h);Start-Sleep -Milliseconds 120}
        Foreground $h
        return @{title=[YanjiWindow]::Title($h)}
    }
    Foreground $h
    $root=[Windows.Automation.AutomationElement]::FromHandle($h)
    $r=[YanjiWindow]::Bounds($h);$width=$r.Right-$r.Left;$height=$r.Bottom-$r.Top
    if($request.action -eq 'open'){
        $file=[string]$request.file
        if(([IO.DriveInfo]::new([IO.Path]::GetPathRoot($file))).DriveType -notin @('Fixed','Removable','Ram')){throw 'Only local drives are available.'}
        if($app.appId -eq 'notepad'){
            $start=New-Object Diagnostics.ProcessStartInfo
            $start.FileName=$catalog.notepad;$start.Arguments='"'+$file+'"';$start.UseShellExecute=$false
            Foreground $h
            [void][Diagnostics.Process]::Start($start)
            return @{refreshWindows=$true}
        }
        $office=Office-App $app.appId $h
        try {
            $activeHandle=if($app.appId -eq 'word'){[long]$office.ActiveWindow.Hwnd} else {[long]$office.Hwnd}
            if($activeHandle -ne $h.ToInt64()){throw 'The active Office window changed. Select the document window again.'}
            $previous=$office.AutomationSecurity
            try {
                $office.AutomationSecurity=3
                Foreground $h
                switch($app.appId){
                    'word' {[void]$office.Documents.Open($file,$false,$false)}
                    'excel' {[void]$office.Workbooks.Open($file,0,$false)}
                    'powerpoint' {[void]$office.Presentations.Open($file,0,0,-1)}
                }
            } finally {$office.AutomationSecurity=$previous}
            return @{refreshWindows=$true}
        } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($office)}
    }
    if($request.action -eq 'replaceText') {
        $office=Office-App 'word' $h
        try {
            $doc=$office.ActiveDocument
            if($app.appId -ne 'word' -or $doc.ReadOnly -or [IO.Path]::GetFullPath([string]$doc.FullName) -ine $request.document){throw 'The selected Word document changed or is read-only.'}
            $needle=[string]$request.oldText;$replacement=[string]$request.newText
            $position=-1;$paragraphCount=0
            foreach($paragraph in $doc.Paragraphs){
                if(++$paragraphCount -gt 10000){throw 'Document too large to verify a unique match.'}
                $range=$paragraph.Range;$body=[string]$range.Text
                $offset=$body.IndexOf($needle,[StringComparison]::Ordinal)
                if($offset -lt 0){continue}
                if($position -ge 0 -or $body.IndexOf($needle,$offset+1,[StringComparison]::Ordinal) -ge 0){throw 'More than one passage matches. Include surrounding text.'}
                $position=$range.Start+$offset
            }
            if($position -lt 0){throw 'The specified passage is missing.'}
            $targetRange=$doc.Range($position,($position+$needle.Length))
            if([string]$targetRange.Text -cne $needle){throw 'The document range no longer matches.'}
            Foreground $h
            $targetRange.Text=$replacement
            return @{replaced=$true;documentPath=$doc.FullName;saveRequired=$true}
        } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($office)}
    }
    if($request.action -eq 'picture') {
        if($app.appId -ne 'word'){throw 'Only Microsoft Word supports this operation.'}
        $office=Office-App 'word' $h
        try {
            $doc=$office.ActiveDocument
            if($doc.ReadOnly -or [IO.Path]::GetFullPath([string]$doc.FullName) -ine $request.document){throw 'The selected document path changed or is read-only.'}
            $imageFile=[string]$request.file
            if(([IO.DriveInfo]::new([IO.Path]::GetPathRoot($imageFile))).DriveType -notin @('Fixed','Removable','Ram')){throw 'Image must be on a local drive.'}
            $inputFile=[IO.File]::Open($imageFile,'Open','Read','Read')
            try {
                $sig=New-Object byte[] 8
                if($inputFile.Length -gt 32MB -or $inputFile.Read($sig,0,8) -ne 8 -or [BitConverter]::ToString($sig) -ne '89-50-4E-47-0D-0A-1A-0A'){throw 'A valid PNG under 32 MiB is required.'}
                $heading=[string]$request.heading
                $match=$null;$count=0;$index=0
                foreach($para in $doc.Paragraphs) {
                    if(++$index -gt 10000){throw 'Document too large for an unambiguous heading check.'}
                    if(([string]$para.Range.Text).Trim([char[]]@(13,10,7,32,9)) -ceq $heading) {$match=$para;$count++}
                    if($count -gt 1){break}
                }
                if($count -ne 1){throw 'Heading is missing or matches more than one paragraph.'}
                Foreground $h
                $before=$doc.InlineShapes.Count;$pos=$match.Range.End
                $undo=$office.UndoRecord;$started=$false;$modified=$false
                try {
                    $undo.StartCustomRecord('Insert research figure');$started=$true
                    $anchor=$doc.Range($pos,$pos);$anchor.InsertBefore([string][char]13);$modified=$true
                    $anchor=$doc.Range($pos,$pos)
                    $picture=$doc.InlineShapes.AddPicture($imageFile,$false,$true,$anchor)
                    $picture.AlternativeText=[string]$request.marker
                    $actual=$doc.InlineShapes.Count
                    if($actual -ne $before+1 -or $picture.Range.Start -lt $pos){throw 'Word did not confirm insertion.'}
                    $undo.EndCustomRecord();$started=$false
                    return @{inserted=$true;heading=$heading;documentPath=$doc.FullName;pictureCountBefore=$before;pictureCountAfter=$actual;saveRequired=$true}
                } catch {if($started){$undo.EndCustomRecord()};if($modified){[void]$doc.Undo(1)};throw}
            } finally {$inputFile.Dispose()}
        } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($office)}
    }
    if($request.action -eq 'save'){
        $expected=[string]$request.file
        if($app.appId -eq 'notepad'){
            if(!$expected -or !([YanjiWindow]::Title($h)).Contains([IO.Path]::GetFileName($expected))){throw 'The selected Notepad tab must match the expected file.'}
            $previous=[IO.File]::GetLastWriteTimeUtc($expected)
            Add-Type -AssemblyName System.Windows.Forms
            Foreground $h;[Windows.Forms.SendKeys]::SendWait('^s')
            $deadline=[DateTime]::UtcNow.AddSeconds(3)
            do {Start-Sleep -Milliseconds 100;Foreground $h;$stamp=[IO.File]::GetLastWriteTimeUtc($expected)} while ($stamp -eq $previous -and [DateTime]::UtcNow -lt $deadline)
            if($stamp -eq $previous){throw 'Could not verify a change to the expected file on disk.'}
            return @{saved=$true;verified=$true;path=$expected}
        }
        $office=Office-App $app.appId $h
        try {
            $doc=switch($app.appId){'word'{$office.ActiveDocument};'excel'{$office.ActiveWorkbook};'powerpoint'{$office.ActivePresentation}}
            $file=[string]$doc.FullName
            if(!$doc.Path -or !$file -or ($expected -and $expected -ine $file) -or ![IO.File]::Exists($file) -or $doc.ReadOnly){throw 'Select an existing writable document at the expected path.'}
            Foreground $h;$doc.Save()
            if(!$doc.Saved){throw 'The application did not confirm saving.'}
            $markers=@($request.markers | Where-Object {$_})
            if($markers.Count){Verify-Package $file $markers}
            return @{saved=$true;verified=$true;path=$file;verifiedPictures=$markers.Count;bytes=(Get-Item -LiteralPath $file).Length}
        } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($office)}
    }
    $nodes=Descendants $root $processId 500
    if($request.action -eq 'screenshot'){
        if($nodes.protected -or $nodes.truncated){throw 'Window contains protected or unverified controls; screenshot unavailable.'}
        Foreground $h;$image=[YanjiWindow]::Screenshot($h);Foreground $h
        return @{data=$image;width=$width;height=$height}
    }
    if($request.action -eq 'read'){
        $rows=New-Object 'Collections.Generic.List[object]'
        foreach($el in $nodes.items){
            try {
                if($el.Current.IsOffscreen){continue}
                $label=[string]$el.Current.Name
                if($label.Length -gt 180){$label=$label.Substring(0,180)}
                $rows.Add(@{runtime=(Runtime-Id $el);role=(Control-Type $el);name=$label;enabled=$el.Current.IsEnabled})
            } catch {continue}
        }
        Foreground $h
        return @{elements=$rows.ToArray();truncated=$nodes.truncated;width=$width;height=$height;title=[YanjiWindow]::Title($h)}
    }
    $targetEl=$null
    if($request.point){
        $point=$request.point
        if($point.width -ne $width -or $point.height -ne $height){throw 'Window size changed; observe the window again.'}
        $sx=$r.Left+[int]$point.x;$sy=$r.Top+[int]$point.y
        if([YanjiWindow]::GetAncestor([YanjiWindow]::At($sx,$sy),2) -ne $h){throw 'Point is covered by another window.'}
        $targetEl=[Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($sx,$sy))
    } else {
        foreach($el in $nodes.items){if((Runtime-Id $el) -eq $request.runtime){$targetEl=$el;break}}
    }
    if(!$targetEl -or !(Trusted-Element $targetEl $h $processId) -or !$targetEl.Current.IsEnabled -or $targetEl.Current.IsOffscreen){throw 'Control is protected, stale or unavailable.'}
    $kind=Control-Type $targetEl;$pattern=$null
    Foreground $h
    if($request.action -eq 'type'){
        if($kind -notin @('Edit','Document')){throw 'Select an editable document or text box.'}
        if($targetEl.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -and !$pattern.Current.IsReadOnly){
            $pattern.SetValue([string]$request.text);return @{entered=$true}
        }
        if($app.appId -eq 'word' -and $kind -eq 'Document'){
            $office=Office-App 'word' $h
            try {if($office.ActiveDocument.ReadOnly){throw 'Document is read-only.'};Foreground $h;$office.Selection.TypeText([string]$request.text);return @{entered=$true}}
            finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($office)}
        }
        if($app.appId -eq 'notepad' -and [YanjiWindow]::SetNoteText($h,[IntPtr]::new([long]$targetEl.Current.NativeWindowHandle),[string]$request.text)){return @{entered=$true}}
        throw 'This control has no supported editable text pattern.'
    }
    if($request.action -ne 'click'){throw 'Unknown Windows operation.'}
    foreach($entry in @(@([Windows.Automation.InvokePattern]::Pattern,'Invoke'),@([Windows.Automation.TogglePattern]::Pattern,'Toggle'),@([Windows.Automation.SelectionItemPattern]::Pattern,'Select'))){
        if($targetEl.TryGetCurrentPattern($entry[0],[ref]$pattern)){$method=$entry[1];$pattern.$method();return @{clicked=$true}}
    }
    if($request.point -and $kind -in @('Button','CheckBox','RadioButton','ListItem','TabItem') -and [YanjiWindow]::ClickButtonAt($h,$sx,$sy)){return @{clicked=$true}}
    throw 'Control does not support a click. Read its available controls again.'
}
try {
    $request=[Console]::In.ReadToEnd() | ConvertFrom-Json
    $result=Invoke-Action $request
    Send-Result $result
} catch {
    Send-Result @{error=$_.Exception.Message}
    exit 1
}
