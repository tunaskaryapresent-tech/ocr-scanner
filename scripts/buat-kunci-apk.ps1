# Membuat kunci rilis APK KlikDo di komputer Windows ini, lalu menyalinnya ke
# clipboard untuk ditempel ke GitHub Secrets. Kunci tidak dikirim ke mana pun.
# Panduan: SETUP-KUNCI-APK.md
$ErrorActionPreference = 'Stop'

$folder = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'KlikDo-Kunci-APK'
$keyFile = Join-Path $folder 'klikdo-release.pfx'
$passwordFile = Join-Path $folder 'password.txt'

if (Test-Path $keyFile) {
    Write-Host "Kunci sudah ada di $folder. Kunci itu yang dipakai, tidak dibuat ulang."
    $password = (Get-Content $passwordFile -Raw).Trim()
} else {
    New-Item -ItemType Directory -Force $folder | Out-Null

    $bytes = New-Object byte[] 24
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $password = [BitConverter]::ToString($bytes).Replace('-', '')
    Set-Content -Path $passwordFile -Value $password -Encoding ASCII

    $cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=KlikDo, O=KlikDo, C=ID' `
        -KeyAlgorithm RSA -KeyLength 4096 -HashAlgorithm SHA256 -KeyExportPolicy Exportable `
        -NotAfter (Get-Date).AddYears(30) -CertStoreLocation 'Cert:\CurrentUser\My'
    try {
        $secure = ConvertTo-SecureString $password -AsPlainText -Force
        Export-PfxCertificate -Cert $cert -FilePath $keyFile -Password $secure | Out-Null
    } finally {
        Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
    }
    Write-Host "Kunci dibuat di $folder"
}

function Show-SecretStep($number, $name, $value) {
    Set-Clipboard $value
    Write-Host ''
    Write-Host "$number. Halaman GitHub dibuka di browser. Isi seperti ini, lalu klik Add secret:"
    Write-Host "   Name   : $name"
    Write-Host '   Secret : tekan Ctrl+V (nilainya sudah disalin)'
    Start-Process 'https://github.com/tunaskaryapresent-tech/ocr-scanner/settings/secrets/actions/new'
    Read-Host '   Tekan Enter di sini jika sudah' | Out-Null
}

Show-SecretStep 1 'ANDROID_KEYSTORE_BASE64' ([Convert]::ToBase64String([IO.File]::ReadAllBytes($keyFile)))
Show-SecretStep 2 'ANDROID_KEYSTORE_PASSWORD' $password

Set-Clipboard ' '
Write-Host ''
Write-Host "3. Cadangkan folder $folder ke tempat pribadi, misalnya flashdisk."
Write-Host '   Jika kunci ini hilang, pengguna harus hapus dan pasang ulang aplikasi lagi.'
