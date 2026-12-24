# Makes the signing key of the Android app on a Windows PC and walks through storing it on GitHub.
# Needs nothing installed. Run it in PowerShell:
#   irm https://raw.githubusercontent.com/fabricefrei/sport-app/main/scripts/make-android-key.ps1 | iex
# The key file stays on this PC, the password is only shown and copied; nothing is sent anywhere by the script.

& {
    $ErrorActionPreference = 'Stop'
    $page = 'https://github.com/fabricefrei/sport-app/settings/secrets/actions'
    $folder = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'sport-app-key'
    $file = Join-Path $folder 'sportapp.p12'

    if (Test-Path $file) {
        Write-Host "There is already a key: $file" -ForegroundColor Yellow
        Write-Host 'Nothing was changed. A new key could not update an app signed with the old one.'
        return
    }

    # 40 random letters and digits
    $letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $byte = New-Object byte[] 1
    $password = ''
    while ($password.Length -lt 40) {
        $random.GetBytes($byte)
        if ($byte[0] -lt $letters.Length * 4) { $password += $letters[$byte[0] % $letters.Length] }
    }

    Write-Host 'Making the key ...'
    New-Item -ItemType Directory -Force $folder | Out-Null
    $cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=Sport App' -KeyAlgorithm RSA -KeyLength 4096 `
        -HashAlgorithm SHA256 -KeyUsage DigitalSignature -KeyExportPolicy Exportable `
        -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddYears(40)
    try {
        $secure = ConvertTo-SecureString $password -AsPlainText -Force
        Export-PfxCertificate -Cert $cert -FilePath $file -Password $secure | Out-Null
    } finally {
        # Only the file is needed, not the copy in the Windows certificate store
        Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
    }

    Write-Host ''
    Write-Host '1. Keep the key' -ForegroundColor Green
    Write-Host "   File:     $file"
    Write-Host "   Password: $password"
    Write-Host '   Put both into your password manager now (the file as an attachment, or on a second device).'
    Write-Host '   GitHub never shows them again, and without them the app has to be reinstalled once more.'
    Read-Host '   Press Enter when both are saved' | Out-Null

    Write-Host ''
    Write-Host '2. Store it on GitHub' -ForegroundColor Green
    Write-Host '   The page with the secrets opens. For each of the two: "New repository secret",'
    Write-Host '   paste the name, paste the value, "Add secret".'
    Start-Process $page
    $secrets = @(
        @('ANDROID_KEYSTORE_BASE64', [Convert]::ToBase64String([IO.File]::ReadAllBytes($file))),
        @('ANDROID_KEYSTORE_PASSWORD', $password)
    )
    foreach ($secret in $secrets) {
        Write-Host ''
        Set-Clipboard $secret[0]
        Write-Host "   $($secret[0])" -ForegroundColor Cyan
        Read-Host '   The name is copied. Paste it into "Name", then press Enter here' | Out-Null
        Set-Clipboard $secret[1]
        Read-Host '   The value is copied. Paste it into "Secret", click "Add secret", then press Enter here' | Out-Null
    }
    Set-Clipboard ' '

    Write-Host ''
    Write-Host 'Done. The next build of the app is signed with this key.' -ForegroundColor Green
}
