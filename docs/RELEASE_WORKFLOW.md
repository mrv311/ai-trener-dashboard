# ErgVibe — Siguran Git & Release Workflow

Ovaj dokument opisuje siguran proces razvoja, testiranja i objave kako aktivni korisnici na produkciji (`https://ergvibe.vercel.app` i ErgVibe Desktop) nikad ne bi dobili neisproban ili pokvaren kod.

---

## 1. Struktura grana

| Grana | Namjena | Deploy / Vidljivost |
|---|---|---|
| `main` | **Produkcija** (zaštićena grana) | Automatski Vercel production deploy (`https://ergvibe.vercel.app`) — koriste svi web i Desktop korisnici. |
| `dev` | **Stalna testna okolina (staging)** | Automatski Vercel preview deploy na stalnom branch URL-u (`https://ergvibe-git-dev-<account>.vercel.app`). |
| `feat/*`, `fix/*`, `chore/*` | **Kratke radne grane** | Odvajaju se od `dev` za pojedini zadatak i brišu nakon spajanja u `dev`. |

### Pravila zaštite za `main`
- Zabranjen direktni `git push` na `main` (uključujući i za vlasnika repozitorija i AI agente).
- Zabranjen `force-push` i brisanje grane `main`.
- Svaka promjena ulazi na `main` isključivo kroz **Pull Request** i nakon što prođe automatski **`Web & Desktop CI`** check.

---

## 2. Jednokratna postavka za `dev` preview okruženje

1. **Pronađi stalni Vercel URL za granu `dev`:**
   - Na Vercel dashboardu otvori projekt `ergvibe` → **Deployments** → nađi deployment za granu `dev` → kopiraj stalni branch URL (oblik `https://ergvibe-git-dev-<tvoj-vercel-scope>.vercel.app`).
2. **Dodaj `dev` URL u Supabase Auth i Intervals.icu OAuth (da prijava radi na `dev`):**
   - Supabase Dashboard → **Authentication → URL Configuration → Redirect URLs** → dodaj:
     `https://ergvibe-git-dev-<tvoj-vercel-scope>.vercel.app/**`
   - Intervals.icu → **Settings → Developer Settings → ErgVibe OAuth App** → **Redirect URIs** → dodaj:
     `https://ergvibe-git-dev-<tvoj-vercel-scope>.vercel.app/`
3. **Provjeri Vercel Environment Variables za `Preview`:**
   - Vercel → **Settings → Environment Variables**: sve server/frontend varijable (`SUPABASE_SERVICE_ROLE_KEY`, `INTERVALS_AUTH_SECRET`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, `STRAVA_*`) trebaju biti uključene za **Preview** (tj. *All Environments*).
4. **(Opcionalno, preporučeno za garažu) Spremi `DEV_PREVIEW_URL` na GitHubu:**
   - GitHub Repo → **Settings → Secrets and variables → Actions → Variables → New repository variable**
   - Name: `DEV_PREVIEW_URL`
   - Value: `https://ergvibe-git-dev-<tvoj-vercel-scope>.vercel.app`
   - Kad je ova varijabla postavljena, svaki testni Desktop Portable `.exe` iz GitHub Actions automatski otvara `dev` okruženje na dupli klik (s oznakom `[PREVIEW]` u naslovu prozora).

---

## 3. Svakodnevni rad (razvoj → test → produkcija)

### Korak A: Razvoj na radnoj grani
```bash
git checkout dev
git pull origin dev
git checkout -b fix/ble-reconnect
# ... izmjene i commitovi ...
git push -u origin fix/ble-reconnect
```

### Korak B: Spajanje u `dev` i testiranje
1. Otvori PR `fix/ble-reconnect → dev` (ili spoji lokalno u `dev`).
   - Za `feat/* → dev` slobodno koristi **Squash and merge** i obriši radnu granu.
2. Pričekaj ~1 minutu da Vercel osvježi stalni `dev` URL.
3. Testiraj na `dev` linku (korisnici na `ergvibe.vercel.app` nisu ni na koji način pogođeni).

### Korak C: Testiranje Desktop / BLE promjena u garaži (bez javnog releasea)
- Čim se nešto u mapi `desktop/` promijeni na `dev` grani (ili na PR-u), automatski se pokreće workflow **Preview ErgVibe Desktop (Test Artifact Only)**.
- Workflow možeš pokrenuti i ručno u bilo kojem trenutku: **GitHub → Actions → Preview ErgVibe Desktop (Test Artifact Only) → Run workflow** (možeš upisati i proizvoljan `target_url`).
- Na dnu završenog Action runa skini artifact **`ErgVibe-Portable-preview-...`** (ZIP sadrži `.exe`).
- **Korisnici ga ne vide** na GitHub Releases stranici — to je isključivo tvoj testni `.exe` za garažu.
- Na Windowsima možeš bilo koji Desktop `.exe` pokrenuti i s ručnim URL-om:
  ```powershell
  .\ErgVibe-Portable-preview-1.1.1-abc1234.exe --url=https://ergvibe-git-dev-....vercel.app
  ```

### Korak D: Objava korisnicima (`dev → main`)
1. Otvori **Pull Request `dev → main`**.
2. Provjeri popis promjena i pričekaj da **`Web & Desktop CI`** pozeleni.
3. Spoji PR koristeći **Create a merge commit** *(važno: za `dev → main` nemoj koristiti Squash, kako bi `dev` i `main` zadržali zajedničku povijest bez konflikata u sljedećem ciklusu)*.
4. Vercel automatski objavljuje novu produkcijsku verziju na `https://ergvibe.vercel.app`.

---

## 4. Javni Desktop Release (`.exe` za korisnike)

Samo kad su promjene u `desktop/` već spojene u `main` i istestirane u garaži:

1. Na radnoj grani (preko `dev → main`) povećaj `"version"` u [`desktop/package.json`](../desktop/package.json) (npr. `"1.1.2"`).
2. Nakon što je promjena spojena na `main`, povuci zadnji `main` i stvori tag koji točno odgovara verziji:
   ```bash
   git checkout main
   git pull origin main
   git tag 1.1.2
   git push origin 1.1.2
   ```
3. Workflow **Release ErgVibe Desktop (Windows)** automatski provjerava:
   - da tag točno odgovara verziji u `desktop/package.json`,
   - da je `desktop/runtime-config.json` u `production` modu,
   - da tagirani commit stvarno pripada `origin/main`,
   zatim builda Installer + Portable `.exe` i objavljuje GitHub Release s automatski generiranim bilješkama.

---

## 5. Hitni Rollback (ako nešto ipak pođe po zlu)

- **Trenutni Web rollback (~10 sekundi):**
  - Vercel Dashboard → **Deployments** → nađi prethodni ispravni `Production` deployment → `...` → **Instant Rollback**.
- **Git rollback (čista povijest):**
  - Napravi `fix/revert-...` granu od `main`, pokreni `git revert -m 1 <merge-commit-sha>`, otvori PR na `main` i spoji.
- **Desktop rollback:**
  - Na GitHub Releases označi prethodni stabilni release kao `Latest` (ili obriši problematični release dok ne izađe popravak).
