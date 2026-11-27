# Windows klient 1.0.3

Faol imtihonda Alt+Tab, Alt+Esc, Alt+F4, Windows tugmasi, Ctrl+Esc,
DevTools/refresh kombinatsiyalari, oynaning fokusni yo‘qotishi, minimizatsiya
yoki yopish urinishi testni darhol to‘xtatadi. Birinchi hodisa serverga
`POST /api/test/violation` orqali yuboriladi: foydalanuvchi bloklanadi,
faol sessiya interrupted holatiga o‘tadi, sabab audit jurnaliga yoziladi.
Login va fan tanlash ekranlarida avtomatik bloklash yo‘q.

Windows klaviatura kuzatuvchisi PowerShell + Win32 hook orqali ishlaydi.
U matn va oddiy tugmalarni saqlamaydi; faqat belgilangan kombinatsiyalarni
xabar qiladi. Kuzatuvchi ishga tushmasa imtihon boshlanmaydi.
Klient yopilganda yordamchi jarayon ham to‘xtaydi.

Internet uzilganida ekran darhol yopiladi va xabar yuborish har 3 soniyada
qayta uriniladi. Serverdagi blok aloqa qaytgach tasdiqlanadi.
Fokus yo‘qolishi tizim oynalari sababli ham yuz berishi mumkin; admin
auditni tekshirib blokni olib tashlashi mumkin. Bu hodisalar cheatingning
isbotlangan dalili emas, imtihon cheklovining buzilishidir.

Bu Windows kiosk siyosati o‘rnini bosmaydi: Ctrl+Alt+Delete, administrator
huquqi, jarayonni majburan o‘chirish yoki o‘zgartirilgan klientni to‘liq
nazorat qilish uchun alohida boshqariladigan Windows muhit kerak.

Serverni ham yangilang; eski serverda `/test/violation` mavjud emas:

```bash
cd ~/imtihon_tizimi
git pull --ff-only
docker compose up -d --build
```

Talaba kompyuterlariga `Imtihon-tizimi-Setup-1.0.3.exe` o‘rnating.
Lokal sinov uchun `LOCAL.md` dagi launcher ishlatiladi; WSL emas,
Windows Electron klient ishga tushishi kerak.
