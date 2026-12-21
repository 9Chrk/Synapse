# Assemble le MSI sur une machine GitHub éphémère. Le certificat ne passe
# ni par la ligne de commande ni par un fichier dans l'espace de travail.
using namespace System.Security.Cryptography.X509Certificates
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REF_TYPE -ne 'tag') {
    throw 'La signature Windows est réservée au runner de publication.'
}
if (!$env:WINDOWS_CERTIFICATE -or !$env:WINDOWS_CERTIFICATE_PASSWORD) {
    throw 'Le certificat Windows de publication est absent.'
}

# Le magasin de ce runner est détruit après le job. Seule la feuille de signature y est importée.
$certs = [X509Certificate2Collection]::new()
try {
    $certs.Import([Convert]::FromBase64String($env:WINDOWS_CERTIFICATE), $env:WINDOWS_CERTIFICATE_PASSWORD,
        [X509KeyStorageFlags]::PersistKeySet -bor [X509KeyStorageFlags]::UserKeySet)
} finally {
    $env:WINDOWS_CERTIFICATE = $null
    $env:WINDOWS_CERTIFICATE_PASSWORD = $null
}
$signers = @($certs | Where-Object HasPrivateKey)
if ($signers.Count -ne 1) { throw 'Le certificat doit fournir une seule identité de signature.' }
$signer = $signers[0]
$store = [X509Store]::new([StoreName]::My, [StoreLocation]::CurrentUser)
$store.Open([OpenFlags]::ReadWrite)
try {
    if ($store.Certificates.Contains($signer)) { throw 'Identité déjà présente dans le magasin du runner.' }
    $store.Add($signer)
    try {
        $stamp = 'http://timestamp.digicert.com'
        $config = @{bundle = @{windows = @{
            certificateThumbprint = $signer.Thumbprint
            digestAlgorithm = 'sha256'
            timestampUrl = $stamp
            tsp = $true
        }}} | ConvertTo-Json -Depth 4 -Compress
        $file = Join-Path $env:RUNNER_TEMP 'synapse.windows.conf.json'
        $config | Set-Content -LiteralPath $file -Encoding utf8NoBOM
        $cli = 'target/release/sy.exe'
        $kit = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
        $tool = Get-ChildItem (Join-Path $kit 'bin/10.*/x64/signtool.exe') -File |
            Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
        if (!$tool) { throw 'SignTool absent du SDK Windows.' }
        & $tool.FullName sign /q /fd SHA256 /sha1 $signer.Thumbprint /tr $stamp /td SHA256 $cli
        if ($LASTEXITCODE -ne 0) { throw 'Signature de la CLI Windows invalide.' }
        Copy-Item -LiteralPath $cli -Destination 'app/src-tauri/binaries/sy-x86_64-pc-windows-msvc.exe' -Force
        Push-Location app/src-tauri
        try {
            & ../ui/node_modules/.bin/tauri.cmd bundle --ci --bundles msi --config tauri.cli.conf.json --config $file
            if ($LASTEXITCODE -ne 0) { throw 'Échec de la création du MSI.' }
        } finally {
            Pop-Location
        }
        $apps = @(Get-ChildItem 'target/release/*.exe' -File | Where-Object Name -ne 'sy.exe')
        $msi = @(Get-ChildItem 'target/release/bundle/msi/*.msi' -File)
        if ($apps.Count -ne 1 -or $msi.Count -ne 1) { throw 'Application ou MSI Windows ambigu ou absent.' }
        foreach ($path in @($cli, $apps[0].FullName, $msi[0].FullName)) {
            $result = Get-AuthenticodeSignature -FilePath $path
            if ($result.Status -ne 'Valid' -or $result.SignerCertificate.Thumbprint -ne $signer.Thumbprint -or !$result.TimeStamperCertificate) {
                throw 'Authenticode absent, invalide ou non horodaté.'
            }
        }
    } finally {
        $store.Remove($signer)
    }
} finally {
    $store.Close()
}
