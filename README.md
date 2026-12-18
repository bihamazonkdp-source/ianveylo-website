# ianveylo.com: upute od početka do prve prodaje

## Što je već napravljeno
- Paddle (LIVE): 3 proizvoda, 5 cijena, client token, obavijest o uplati na https://ianveylo.com/api/paddle
- Stranica otvara Paddle naplatu; lažne skočne obavijesti su uklonjene.
- Worker šalje linkove emailom (Brevo) i isključuje ih nakon povrata novca.

## Folder
    public/index.html        stranica
    public/assets/images/    slike
    src/worker.js            uplate, email, preuzimanje, video
    wrangler.jsonc           postavke za Cloudflare

Knjige (PDF) NIKAD ne stavljaj na GitHub. Idu samo u R2.

## Nedostaje jedna slika
`image-01.jpg` (naslovna slika videa) nije poslana. Dodaj je u `public/assets/images/`.

## 1. GitHub
1. Raspakiraj zip.
2. github.com > New repository > ime `ianveylo-website` > **Private** > Create.
3. "uploading an existing file" > povuci SADRŽAJ foldera (public, src, wrangler.jsonc, README.md) > Commit.
   `.gitignore` je skriven; nije obavezan.

## 2. Cloudflare spremnik (knjige i video)
1. Dashboard > R2 > Create bucket > ime `ianveylo-books` (R2 može tražiti karticu).
2. Ubaci datoteke pod točno ovim imenima:
   - `the-obedience-protocol.pdf`
   - `the-final-protocol.pdf`
   - `video-01.mp4`
Bucket ostaje privatan.

## 3. Spoji GitHub s Cloudflareom
1. Workers & Pages > Create > Import a repository > odaberi `ianveylo-website`.
2. Ime projekta mora biti `ianveylo-website`. Build command ostavi prazno, Deploy command `npx wrangler deploy`.
3. Deploy. Otvori dobivenu `.workers.dev` adresu i provjeri slike i video.
   (Naplata ondje ne radi jer ta adresa nije odobrena u Paddleu.)

## 4. Brevo
1. Senders, Domains & Dedicated IPs > Domains > dodaj `ianveylo.com` i upiši DNS zapise u Cloudflare.
2. SMTP & API > API Keys > novi ključ.
3. Ako Brevo blokira nepoznate IP adrese za API (Security > Authorised IPs), isključi to, jer Cloudflare nema stalnu IP adresu.

## 5. Ključevi
Paddle:
- Developer tools > Authentication > novi API key, samo Customers: Read i Adjustments: Read.
- Developer tools > Notifications > "ianveylo.com book delivery" > kopiraj secret key.

Cloudflare > Worker > Settings > Variables and Secrets > dodaj kao tip **Secret**:

| Ime | Vrijednost |
|---|---|
| PADDLE_WEBHOOK_SECRET | secret key obavijesti |
| PADDLE_API_KEY | Paddle API key |
| BREVO_API_KEY | Brevo ključ |
| LINK_SECRET | dugi nasumični niz (40+ znakova); ne mijenjaj ga poslije, stari linkovi prestaju raditi |

Ključeve nikad ne upisuj u GitHub.

## 6. Domena
1. Na starom projektu ukloni custom domain `ianveylo.com`.
2. Worker `ianveylo-website` > Settings > Domains & Routes > Add > Custom domain > `ianveylo.com`.

## 7. Paddle
1. Checkout > Website approval > dodaj `ianveylo.com` i pričekaj odobrenje.
2. Checkout > Checkout settings > Default payment link: `https://ianveylo.com/checkout`
   (stranica `public/checkout.html` je naša Paddle naplata; gumbi na stranici vode na `/checkout?items=all` ili `b1`, `b1x`, `b2`, `b2x`, npr. `/checkout?items=b1:1,b2:1`)
3. Dovrši provjeru računa i podatke za isplatu ako Paddle to još traži.

## 8. Test
1. Kupi jednu knjigu pravom karticom.
2. Provjeri email (i spam) i preuzmi knjigu.
3. Napravi povrat u Paddleu; nakon odobrenja link mora prestati raditi.

Ako email ne stigne: Paddle > Notifications > logs (odgovor), zatim Cloudflare > Worker > Logs.

## Kasnije izmjene
Promijeni datoteku na GitHubu; Cloudflare sam objavi novu verziju.
