# Umidjon O‘quv Markaz

Windows va Android ilovalari React interfeysini WebView ichida ochadi. Flutter veb fayllarni qurilmadagi loopback orqali beradi va `/api` so‘rovlarini tanlangan serverga uzatadi.

## Mahalliy tekshiruv

Loyiha ildizida Node.js 24 yoki yangirog‘i va Dart 3.13.7 yoki yangirog‘ini o‘z ichiga olgan Flutter SDK kerak. Flutter 3.47.9 loyiha yaratilgan SDK versiyasi.

```powershell
npm.cmd ci
powershell -ExecutionPolicy Bypass -File flutter_app\build-apps.ps1 -AssetsOnly
Set-Location flutter_app
flutter pub get --enforce-lockfile
flutter analyze
flutter test
```

Windows uchun Visual Studio’ning **Desktop development with C++** komponentlari va ishga tushirish uchun **Edge WebView2 Runtime** kerak. Android build uchun Flutter tanigan Android SDK va qabul qilingan SDK litsenziyalari kerak. Har bir platformani `flutter build windows --release` yoki `flutter build apk --release` orqali alohida yig‘ish mumkin.

APK va Windows o‘rnatuvchisini birga yig‘ish uchun Inno Setup 6 ham kerak. Loyiha ildizidan quyidagi buyruqni bajaring.

```powershell
powershell -ExecutionPolicy Bypass -File flutter_app\build-apps.ps1
```

Skript odatda yakuniy fayllarni loyiha papkasining yonidagi `umidjon oquv markaz` papkasiga yozadi. Boshqa joyni `-OutputDirectory` orqali berish mumkin.

## Serverga ulanish

- Server noutbukida `start.bat` loyihani Windows ilovasi uchun ro‘yxatdan o‘tkazadi. Avtomatik rejimda Windows ilovasi mahalliy serverni tekshiradi va ro‘yxatdan o‘tgan server kerak bo‘lsa uni ishga tushiradi.
- Boshqa qurilmada **Server sozlamalari** orqali serverning IP yoki HTTPS manzilini kiriting. Nostandart port ishlatilsa, uni manzilga qo‘shing. Wi-Fi orqali ulanish uchun ikkala qurilma bir tarmoqda bo‘lishi kerak.
- **Avtomatik** tugmasi saqlangan manzilni olib tashlaydi. Mahalliy server mavjud bo‘lmasa, ilova Render serverini sinaydi va undan keyin Wi-Fi tarmog‘ida qidiradi.
