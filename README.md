# Kenalan Bot 🌸 (versi Netlify, gratis tanpa kartu)

Bot Discord perkenalan member baru, multi-server, dengan dashboard web. Versi ini **tidak butuh bot yang menyala terus**: Discord memanggil alamat situsmu setiap ada yang menekan tombol atau mengirim form (mode *interactions-only*). Semuanya jalan di Netlify Functions, data disimpan di Netlify Blobs.

## Yang berfungsi
- Panel + tombol + form kenalan, hasil kenalan diposting ke channel perkenalan
- Role Member otomatis diberikan setelah kenalan (tiap server memilih role-nya sendiri)
- Dashboard: login Discord, warna, gambar, format pertanyaan, Setup otomatis, Cek pengaturan
- `/panel` di Discord (didaftarkan otomatis saat admin pertama kali login ke dashboard)

## Yang tidak ada dibanding versi lama
Karena butuh koneksi yang menyala terus, ini dihapus: pesan welcome otomatis saat member masuk, role "Belum Kenalan", dan pesan sapaan saat bot diundang. Status bot juga tampak offline di daftar member, tapi tombolnya tetap berfungsi. Server Members Intent tidak dibutuhkan lagi.

Untuk mengunci chat: di channel umum cabut `Send Messages` dari `@everyone`, beri ke role Member. Member baru bisa melihat channel tapi baru bisa mengetik setelah kenalan.

## Deploy (sekali saja)

1. **Upload ISI folder ini ke GitHub** (bukan folder pembungkusnya; `index.html` dan `netlify.toml` harus ada di paling atas repo) (repo pribadi boleh). Jangan upload `.env`.
2. Di https://app.netlify.com → **Add new site → Import an existing project** → pilih repo. Build command kosongkan, publish directory `.` (sudah diatur di `netlify.toml`; `index.html` ada di folder utama). Setelah jadi, catat alamatnya, mis. `https://nama-situs.netlify.app`.
3. Di Netlify → **Site configuration → Environment variables**, isi:

| Variable | Isi |
|---|---|
| `TOKEN` | Developer Portal → Bot → Reset Token |
| `CLIENT_ID` | `1577496092537257994` (Application ID) |
| `CLIENT_SECRET` | OAuth2 → Client Secret |
| `PUBLIC_KEY` | `656b8893a920a1e5b77edbc25c07ee76705de9638b92e77174136a1b48e2ca5f` (Public Key, bukan rahasia) |
| `BASE_URL` | opsional, hanya jika pakai domain sendiri |

4. **Deploy ulang** (Deploys → Trigger deploy) supaya variabel terbaca.
5. Di Developer Portal:
   - **General Information → Interactions Endpoint URL**: `https://nama-situs.netlify.app/interactions` → Save. Discord langsung mengetes alamat itu; kalau gagal, cek `PUBLIC_KEY` dan pastikan sudah deploy ulang.
   - **OAuth2 → Redirects**: tambahkan `https://nama-situs.netlify.app/auth/callback`.
6. Buka `https://nama-situs.netlify.app`, **Masuk dengan Discord**. Selesai. Bagikan alamat itu ke admin server lain: mereka tinggal invite bot, login, dan klik **Setup otomatis**.

## Alur admin server
1. Undang bot → dashboard → Masuk dengan Discord → pilih server → **Atur**.
2. Tab **Umum**: **Setup otomatis** (membuat role Member dan #perkenalan), atau pilih role/channel yang sudah ada. Lalu **Cek pengaturan**.
3. Atur tampilan di tab Panel / Format Kenalan / Hasil Kenalan → **Simpan** → **Kirim panel**.
4. Role bot harus berada **di atas** role Member (Server Settings → Roles), kalau tidak Discord menolak pemberian role.

Placeholder teks: `{user}`, `{name}`, `{server}`, `{fields}` (khusus panel).

## Catatan
- Gambar maksimal 4 MB (batas Netlify Functions).
- Member lama ikut terkunci sampai punya role Member; beri sekali lewat Server Settings → Roles → Member → Members.
- Pantau pemakaian gratis di dashboard Netlify; syarat paket bisa berubah.
- Jangan bagikan `TOKEN` dan `CLIENT_SECRET`. Kalau pernah terbagikan, reset di Developer Portal.
