# WSL Ubuntu + Windows lokal ishga tushirish

Docker Desktop ishlayotgan bo‘lsin. WSL terminalida:

```bash
cd /mnt/c/Users/CYBERTRON/Desktop/_Codex_/Imtihon_tizimi
bash start-local.sh
```

Backend, MongoDB va admin panel Dockerda, klient Windows Electron sifatida ochiladi. Admin panel: http://localhost:8082. Login va parol terminalga chiqariladi. Talabani lokal panelda yarating. Birinchi startda `.env.local` yaratiladi; keyingi startlarda saqlanadi. Baza `imtihon-local_mongodb_data` volume ichida saqlanadi.

Kod yangilangandan keyin: `bash start-local.sh --build`.
Faqat backendni tekshirish: `bash start-local.sh --check`.
To‘xtatish: klientni yoping (testdan tashqarida Ctrl+Shift+O), so‘ng `bash stop-local.sh`.
Loglar: `docker logs --tail=100 imtihon-local-api`.

Linux Node/npm kerak emas. Windows Node.js va klient dependencylari birinchi o‘rnatishda kerak bo‘lishi mumkin. 8082 port band bo‘lsa shu portdagi eski servisni aniqlang.
