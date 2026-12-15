# Fanlar, sinf testlari va oylik kartochkalar

## 1. Fan va sinf testlari

1. Admin panel: **Fanlar → Fanlar va sinf testlari → Fan qo‘shish**
   (masalan, `Kiberxavfsizlik`).
2. Fan kartochkasida **+ Sinf testi** tugmasini bosing. Test qaysi sinf(lar)
   uchunligini belgilang (1–11). Bir nechta sinf bitta testni ishlashi mumkin,
   masalan `10-11`.
3. Bitta fan ichida bir sinf darajasi faqat bitta testda bo‘ladi. Server
   ustma-ust tushishni rad etadi.
4. Savollarni qo‘lda yoki DOCX import orqali kiriting.
5. Testlarni oylik stackga qo‘shing: **Oylik stacklar → Mavjud test**.
   Fan nomini belgilasangiz, uning barcha sinf testlari tanlanadi.

Eski (sinfga bo‘linmagan) testlar yangilanishdan keyin fan ichida
**«Umumiy»** test bo‘lib qoladi. Savollari va natijalari saqlanadi. Sinf
testlarini qo‘shgach, kerak bo‘lsa «Umumiy» testni o‘chiring.

## 2. Sinf uchun kartochkalar

1. **Foydalanuvchilar → Sinf uchun ID yaratish**.
2. Sinfni (masalan, `7-A`) va o‘quvchilar sonini kiriting. Har bir fan uchun
   sinf raqamiga mos test avtomatik tanlanadi. Mos test bo‘lmasa
   «mos test yo‘q» deb ko‘rsatiladi. Kerak bo‘lsa qo‘lda o‘zgartiring yoki
   «— Ishlamaydi» ni tanlang.
3. **ID yaratish** bosilganda qaysi fandan qaysi test ishlanishi ko‘rsatiladi
   va tasdiq so‘raladi. Bir martada 1–50 ta akkaunt yaratiladi.
4. **Kartochkalarni PDF yuklab olish**. A4 sahifada 8 ta kartochka.

O‘quvchi faqat o‘ziga biriktirilgan sinf testini ko‘radi va ishlaydi.
Ism-familiya to‘ldirilmaguncha test boshlanmaydi.

PDFni oynani yopishdan oldin saqlang: bazada parolning bcrypt xeshi
saqlanadi, asl parol qayta ko‘rsatilmaydi.

**Sinf testlari** tugmasi butun sinf akkauntlarining testlarini bir yo‘la
almashtiradi. Kartochkalar o‘zgarmaydi.

## 3. Oy yakuni

1. **Foydalanuvchilar → Oyni yakunlash**. Barcha faol kartochkalar arxivga
   o‘tadi: ular bilan kirib bo‘lmaydi, natijalar saqlanadi. Test ishlayotgan
   o‘quvchi bo‘lsa amal bajarilmaydi.
2. Keyingi oy uchun yangi kartochkalar yarating.
3. **Arxiv → Arxivni tozalash** arxivdagi akkauntlarni butunlay o‘chiradi.
   Natijalar hisobot va dashboardda o‘quvchi ismi va sinfi bilan qoladi.
   Bu amal qaytarilmaydi. Xato arxivlangan akkauntni tozalashdan oldin
   **Arxivdan qaytarish** tugmasi bilan tiklash mumkin.

## Serverni yangilash

Avval faol imtihonlar tugaganiga ishonch hosil qiling va bazadan backup oling.

```bash
cd ~/imtihon_tizimi
git pull --ff-only
docker compose up -d --build
```

Server ishga tushganda migratsiya avtomatik bajariladi (qayta ishga
tushirish xavfsiz): eski fanlar «Umumiy» test bo‘ladi, o‘quvchilar
biriktirilgan testlarni saqlab qoladi. Admin panelni Ctrl+F5 bilan
yangilang. Windows klientni qayta o‘rnatish shart emas.
