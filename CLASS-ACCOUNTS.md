# Sinf uchun kirish kartochkalari

1. Admin panel: **Foydalanuvchilar → Sinf uchun ID yaratish**.
2. Sinfni (masalan, `7-A`), o‘quvchilar sonini va fanlarni tanlang.
3. **ID yaratish** tugmasini bosing. Bir martada 1–50 ta akkaunt yaratiladi.
4. **Kartochkalarni PDF yuklab olish** tugmasini bosing. A4 sahifada 8 ta
   kartochka bo‘ladi; har birida sinf, shaxsiy ID va parol ko‘rsatiladi.
5. Kartochkalarni bittadan tarqating. O‘quvchi ID/parol bilan kirib,
   ism-familiyasini yozadi. Sinf tayyor turadi va o‘zgartirilmaydi.

Rol avtomatik `student`. Ism-familiya to‘ldirilmaguncha test boshlanmaydi.
Eski akkauntlar ishlashda davom etadi. Foydalanuvchilar qidiruvida sinf
nomini yozib o‘sha sinf akkauntlarini topish mumkin.

PDFni oynani yopishdan oldin saqlang: bazada parolning bcrypt xeshi
saqlanadi, asl parol qayta ko‘rsatilmaydi. PDF yo‘qolsa admin foydalanuvchi
tahrirlash oynasida yangi parol belgilashi mumkin. Yaratish vaqtida aloqa
uzilsa, takrorlashdan oldin foydalanuvchilar ro‘yxatini tekshiring.

Serverni yangilash:

```bash
cd ~/imtihon_tizimi
git pull --ff-only
docker compose up -d --build
```

Admin panelni Ctrl+F5 bilan yangilang. O‘quvchi kompyuterlariga
`Imtihon-tizimi-Setup-1.0.4.exe` o‘rnating.
