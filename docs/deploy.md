# Cloxa live zetten — stappenplan

Voor de VPS, DNS, Supabase en de eerste deploy. Geen devops-voorkennis nodig; volg de
stappen in volgorde. Details staan in commentaar in `deploy/*` en `Dockerfile`.

## 1. VPS bij Hostinger

- Kies een datacenter **in de EU** (bv. Frankfurt/Amsterdam), Ubuntu 24.04 LTS.
- De commando's hieronder zijn voor **Windows PowerShell**, vanuit de hoofdmap van deze
  repository. Vervang `VPS-IP` telkens door het IP-adres van de server.

**Stap 1: jouw eigen sleutel.** Kies een wachtzin als het commando erom vraagt.

```powershell
ssh-keygen -t ed25519 -f "$HOME\.ssh\cloxa_admin"
Get-Content "$HOME\.ssh\cloxa_admin.pub" | ssh root@VPS-IP "mkdir -p .ssh; chmod 700 .ssh; cat >> .ssh/authorized_keys; chmod 600 .ssh/authorized_keys"
```

Hier typ je nog het root-wachtwoord van Hostinger. Controleer daarna dat het zonder dat
wachtwoord lukt: `ssh -i "$HOME\.ssh\cloxa_admin" root@VPS-IP`.

**Stap 2: het bootstrap-script.**

```powershell
scp -i "$HOME\.ssh\cloxa_admin" deploy/scripts/bootstrap-vps.sh root@VPS-IP:
ssh -i "$HOME\.ssh\cloxa_admin" root@VPS-IP "bash bootstrap-vps.sh"
```

- Dit installeert Docker, maakt een `cloxa`-gebruiker (met jouw sleutel), zet de
  firewall (ufw) op alleen 22/80/443, zet fail2ban en automatische beveiligingsupdates
  aan, en zet wachtwoord-login voor SSH uit.
- Staat er nog geen SSH-sleutel op de server, dan stopt het script vóór die laatste
  stap: anders kon niemand nog inloggen. Doe dan stap 1 en draai het opnieuw.
- **Belangrijk:** houd de sessie waarin je werkt open en controleer in een **tweede**
  venster dat `ssh -i "$HOME\.ssh\cloxa_admin" cloxa@VPS-IP` werkt.

**Stap 3: een aparte sleutel voor de deploys.** Druk twee keer op Enter bij de vraag
naar een wachtzin: GitHub kan er geen intypen.

```powershell
ssh-keygen -t ed25519 -C "cloxa-deploy" -f "$HOME\.ssh\cloxa_deploy"
Get-Content "$HOME\.ssh\cloxa_deploy.pub" | ssh -i "$HOME\.ssh\cloxa_admin" cloxa@VPS-IP "cat >> .ssh/authorized_keys"
Get-Content -Raw "$HOME\.ssh\cloxa_deploy" | Set-Clipboard
```

Het laatste commando zet de privésleutel op het klembord: plak hem in `VPS_SSH_KEY` (zie
§5) en verwijder daarna het bestand `cloxa_deploy` van je computer.

**Stap 4: de vingerafdruk van de server**, voor `VPS_KNOWN_HOSTS`:

```powershell
ssh-keyscan -t ed25519 VPS-IP
ssh -i "$HOME\.ssh\cloxa_admin" cloxa@VPS-IP "cat /etc/ssh/ssh_host_ed25519_key.pub"
```

De lange code moet in beide antwoorden dezelfde zijn. De regel van het eerste commando
(die met het IP-adres begint) is de waarde voor `VPS_KNOWN_HOSTS`.

## 2. DNS bij Hostinger

Bij het domein `cloxa.app`, in het Hostinger DNS-paneel:

- `A` record `@` → IPv4 van de VPS
- `AAAA` record `@` → IPv6 van de VPS (indien beschikbaar)
- `A`/`AAAA` record `www` → zelfde IP (Caddy redirect't `www` naar het kale domein)
- SPF: `TXT` record `@` met de waarde uit het Hostinger mailpaneel (meestal
  `v=spf1 include:_spf.hostinger.com ~all`, exacte tekst staat in het paneel)
- DKIM: `TXT` record, naam en waarde exact zoals getoond in het Hostinger mailpaneel
  (E-mail → DKIM)
- DMARC: `TXT` record `_dmarc` met `v=DMARC1; p=quarantine; rua=mailto:<jouw adres>`
  (start met `quarantine`, niet meteen `reject`)

DNS-wijzigingen kunnen uren duren om overal door te komen.

## 3. Supabase-project (Frankfurt)

- Maak een nieuw project in de regio **Frankfurt (eu-central-1)** en neem het
  **Pro**-plan (nodig voor backups en de sessielimiet hieronder).
- `supabase/config.toml` geldt alleen voor de lokale stack. Op het gehoste project zet
  je alles hieronder met de hand in het dashboard.

| Waar in het dashboard                                     | Waarde                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth → URL Configuration → Site URL                       | `https://cloxa.app`                                                                                                                                                                                                                                                                                                                                                                                       |
| Auth → URL Configuration → Redirect URLs                  | precies `https://cloxa.app/auth/confirm` en `cloxa://uitnodiging`, geen `/**`. De mails linken via `{{ .SiteURL }}/auth/confirm` (`supabase/templates/*.html`). `cloxa://uitnodiging` wordt nooit geopend: de app geeft het mee zodat de mail een uitnodiging wordt. Ontbreekt het, dan krijgt een uitgenodigde de gewone inlogmail                                                                       |
| Auth → Sign In / Providers → Allow new users to sign up   | **uit** (Cloxa nodigt gebruikers zelf uit)                                                                                                                                                                                                                                                                                                                                                                |
| Auth → Email → OTP                                        | lengte **8**, geldigheid **600** seconden. De app neemt 6 tot 8 cijfers aan, dus dit kan zonder release. Met 6 cijfers valt een code rechtstreeks bij Supabase te raden, buiten onze eigen begrenzing om                                                                                                                                                                                                  |
| Auth → Email Templates                                    | plak de HTML uit `supabase/templates/*.html` en vul ook het onderwerp in (anders blijft het Engelse standaardonderwerp): Invite: `Je bent uitgenodigd voor Cloxa`; Magic link (ook de uitnodiging): `{{ if eq .RedirectTo "cloxa://uitnodiging" }}Je bent uitgenodigd voor Cloxa{{ else }}Je inlogcode voor Cloxa{{ end }}`; MFA factor enrolled: `Nieuwe beveiligingsapp gekoppeld aan je Cloxa-account` |
| Auth → Email Templates → Notifications                    | **MFA factor enrolled** aan (sjabloon `mfa_factor_enrolled_notification.html`)                                                                                                                                                                                                                                                                                                                            |
| Auth → SMTP Settings                                      | Hostinger SMTP: host, poort 465/587, gebruikersnaam, wachtwoord, afzender op `cloxa.app`                                                                                                                                                                                                                                                                                                                  |
| Auth → Rate Limits → Rate limit for sending emails        | **200 tot 300 per uur** (standaard met eigen SMTP is 30). Uitnodigingen en inlogcodes delen dit budget, dus onboardingdag en maandagochtend lopen anders vast                                                                                                                                                                                                                                             |
| Auth → Rate Limits → Rate limit for sign-ups and sign-ins | **100 tot 150 per 5 minuten**, nooit verlagen                                                                                                                                                                                                                                                                                                                                                             |
| Auth → Rate Limits → Rate limit for token verifications   | **100 tot 150 per 5 minuten**, nooit verlagen                                                                                                                                                                                                                                                                                                                                                             |
| Auth → Rate Limits → Rate limit for token refreshes       | **1800 per 5 minuten** (standaard 150), nooit verlagen. Laat het dashboard dat niet toe, neem dan het hoogste getal dat mag                                                                                                                                                                                                                                                                               |
| Auth → Sessions → Time-box user sessions                  | **720 uur** (Pro). Zonder dit verlopen sessies van medewerkers nooit (ADR 002 gaat uit van 30 dagen)                                                                                                                                                                                                                                                                                                      |
| Auth → Attack Protection → Captcha                        | **uit**. De app controleert Turnstile zelf, alleen op het aanvraagformulier. Zet je dit aan, dan werkt inloggen niet meer                                                                                                                                                                                                                                                                                 |
| Auth → MFA                                                | **TOTP** aan                                                                                                                                                                                                                                                                                                                                                                                              |
| Settings → Database → SSL Configuration                   | **Enforce SSL on incoming connections** aan                                                                                                                                                                                                                                                                                                                                                               |
| Settings → Data API → Max rows                            | **1000** (de standaard), nooit lager. De app leest lange lijsten in stukken van 1000; staat dit lager, dan vallen er regels weg zonder foutmelding                                                                                                                                                                                                                                                        |

Waarom de limieten ruim moeten: de app praat met Supabase vanaf de server, dus alle
gebruikers delen het IP-adres van de VPS en delen de limieten per IP. De app stuurt het
IP-adres van de gebruiker wel mee (`X-Forwarded-For`), maar het gehoste Supabase telt
daar niet op. Dat doet het alleen met de header `Sb-Forwarded-For`, die je apart aanzet
en die alleen met de geheime sleutel werkt, en die sleutel gebruiken we nooit voor
verzoeken van gebruikers. We verhogen dus de limieten. De app heeft zelf per e-mailadres
en per IP een eigen begrenzing (ADR 003).

Waarom 1800 voor "token refreshes": een login wordt elk uur vernieuwd, en ook wanneer
iemand Cloxa na meer dan een uur weer opent. Bij het begin van de werkdag doet iedereen
dat in dezelfde minuten, soms met twee tabbladen. 1800 per 5 minuten is genoeg voor
ongeveer 1500 mensen tegelijk. Is de limiet bereikt, dan verliest niemand zijn login:
men ziet "Probeer het opnieuw" en een druk op de klok blijft op het toestel staan. Eén
IP-adres kan er bij ons hoogstens 600 per 5 minuten gebruiken, en hoogstens 30 die
Supabase weigert.

- **Hostinger-limiet:** kijk in het Hostinger-mailpaneel hoeveel mails per uur en per
  dag een mailbox mag versturen. De Supabase-limiet hierboven moet daarbinnen blijven.
- **Netwerkbeperking voor de database:** voor de pilot **uit**. De app praat met
  Supabase over HTTPS (de API), niet rechtstreeks met Postgres; de beperking raakt
  alleen directe Postgres-verbindingen, en daar draait de migratiestap in GitHub Actions
  (wisselende IP's) mee. Bescherming: een sterk database-wachtwoord
  (`SUPABASE_DB_PASSWORD`) en SSL-only. Zet je de beperking later toch aan, dan breekt
  `supabase db push` in de deploy.

## 4. `.env.production` op de server

- Kopieer `deploy/env.production.example` naar `~/cloxa/.env.production` op de VPS (als
  de `cloxa`-gebruiker, niet root).
- Vul elke waarde in; genereer de geheimen zoals in de comments beschreven
  (`openssl rand -base64 48` voor `AUTH_HASH_PEPPER` en `FLOW_COOKIE_SECRET`, de
  node-eenregelaar voor `EXPORT_SIGNING_KEY`).
- `chmod 600 ~/cloxa/.env.production` — dit bestand nooit committen.
- Zet ook `deploy/docker-compose.yml` en `deploy/Caddyfile` op de server, in dezelfde
  map (`~/cloxa/deploy/`).
- Wil je een mail bij elke nieuwe pilotaanvraag? Vul dan alle zes de `SMTP_*`/
  `OPERATOR_EMAIL`-variabelen in (Hostinger SMTP). Zonder worden aanvragen alleen
  opgeslagen. De aanvrager krijgt nooit automatisch een mail.

## 5. GitHub secrets en environment

Deze repository is publiek. Zet geheimen daarom in een **environment**, nooit bij de
gewone repository secrets: daar kan elke workflow op elke branch erbij. Staan ze er al,
verwijder ze dan na het overzetten.

- **Environment `production`** (Settings → Environments → New environment):
  - _Required reviewers_: jijzelf (minstens één persoon). Zonder goedkeuring raakt geen
    workflow de database of de server aan.
  - _Deployment branches and tags_: "Selected branches and tags", met één regel van het
    type **tag**: `v*`.
  - _Environment secrets_: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`,
    `SUPABASE_PROJECT_REF`, `VPS_HOST` (het IP-adres), `VPS_USER` (`cloxa`),
    `VPS_SSH_KEY` en `VPS_KNOWN_HOSTS` (allebei uit §1).
- **Environment `production-build`**: dezelfde tagregel `v*`, **zonder** reviewer. Eén
  secret: `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (32 willekeurige bytes in base64,
  `openssl rand -base64 32`). Eén keer aanmaken en daarna nooit wijzigen: bij een andere
  sleutel kunnen pagina's die vóór een deploy geopend waren niet meer klokken. De
  workflow stopt als hij ontbreekt.
- **Variables** (Settings → Secrets and variables → Actions → Variables; geen geheimen,
  publieke waarden): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
  `CLOXA_SITE_URL=https://cloxa.app`. Optioneel, voor een extra kopie vóór elke
  migratie: `BACKUP_AGE_RECIPIENT` en `SUPABASE_POOLER_HOST` (zie
  `docs/runbooks/backup-copy.md`).
- **Image-registry (GHCR):** het pakket `cloxa-web` **moet privé zijn**: de sleutel
  `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` zit in de image. Kijk het na de eerste deploy na
  (organisatie → Packages → cloxa-web → Package settings → Change visibility). De
  workflow stopt als het pakket publiek is. De deploy-job logt op de VPS in met zijn
  eigen korte `GITHUB_TOKEN` (alleen lezen, vervalt als de job eindigt) en logt daarna
  weer uit. Er staat dus geen blijvend token op de server.
- **Branch protection** voor `main`: maak `checks`, `image`, `database` en `secrets`
  verplicht. Bij een pull request met alleen documenten slaat CI de eerste drie over;
  dat telt als geslaagd.

## 6. Eerste deploy

- Start eerst met de hand de browsertests op `main` (Actions → Browser tests → Run
  workflow): inloggen, klokken, kiosk, een correctie en klokken zonder internet. De
  deploy wacht hier niet op.
- Tag de **laatste** commit van `main` (alleen die krijgt CI) en push de tag:
  `git tag v0.1.0`, daarna `git push origin v0.1.0`. Of start de workflow met de hand
  vanaf een tag (Actions → Deploy → Run workflow).
- De workflow controleert dat de tag op `main` staat, dat de juridische teksten klaar
  zijn (§9) en dat CI geslaagd is (`checks`, `image`, `database` en `secrets`), bouwt en
  pusht de image naar GHCR, wacht op goedkeuring, past de migraties toe, controleert de
  hashketens en de geplande taken, en deployt daarna over SSH.
- Volg de run in de Actions-tab. Na afloop: check `https://cloxa.app/healthz`.
- De app controleert zijn `.env.production` bij het opstarten. Staat er iets fout in,
  dan stopt de container met een regel "Invalid runtime config, check: <namen>" (nooit
  de waarden) en faalt de healthcheck; de vorige versie blijft dan draaien.

### Na de eerste `db push`: controleer de bewaartermijn-job

De migraties zetten de taken alleen aan als `pg_cron` beschikbaar is; anders staat er
alleen een melding in de uitvoer. De deploy controleert daarom na de migraties dat alle
zes de taken ingepland zijn (stap "Verify scheduled jobs") en stopt anders vóór de
containerwissel. Bij `pnpm --filter @cloxa/web db:migrate --check` faalt het commando
dan ook. Zelf kijken, in de SQL-editor van Supabase:

```sql
select jobname, schedule from cron.job;
```

Verwacht: `cloxa-retention` (`15 1 * * *`), `cloxa-anonymise-closed` (`45 1 * * *`,
gesloten organisaties na 30 dagen: namen weg), `cloxa-purge-closed` (`0 2 * * *`, na een
jaar alles wissen), `cloxa-integrity-step` (`*/2 3-4 * * *`, controle van de hashketens
in stappen, ADR 017), `cloxa-integrity` (`0 5 * * *`, het resultaat daarvan) en
`cloxa-purge-attempts` (`0 * * * *`). Na een dag:

```sql
select status, start_time from cron.job_run_details order by start_time desc limit 5;
```

Verwacht: `succeeded`. Ontbreekt er een, zet dan `pg_cron` aan (Database → Extensions)
en plan de taken met de hand in (één keer; een taak die er al is, blijft gewoon staan):

```sql
select cron.schedule('cloxa-retention', '15 1 * * *', 'select private.run_retention()');
select cron.schedule('cloxa-anonymise-closed', '45 1 * * *', 'select private.run_org_anonymisation()');
select cron.schedule('cloxa-purge-closed', '0 2 * * *', 'select private.run_org_purge()');
select cron.schedule('cloxa-integrity-step', '*/2 3-4 * * *', 'select private.integrity_step()');
select cron.schedule('cloxa-integrity', '0 5 * * *', 'select private.integrity_report()');
select cron.schedule('cloxa-purge-attempts', '0 * * * *', 'select private.purge_attempts()');
```

Zie ook ADR 007.

### Vóór je een migratie mergt

Controleer in Supabase → Database → Backups dat er een recente backup is. Terugzetten
gaat alleen via Supabase, zie `docs/runbooks/restore.md`.

De index `clock_events_employee_server_at_idx` (migratie `20261211002600`) wordt
niet-concurrent aangemaakt: dat blokkeert schrijven op `clock_events` heel even, wat bij
de grootte van de pilot geen probleem is.

## 7. Rollback

- Een rollback wisselt **alleen de image**. Migraties draai je nooit terug: het schema
  blijft zoals het is. Fouten in het schema los je met een nieuwe migratie vooruit op
  (forward-fix).
- Daarom geldt de **expand/contract-regel** voor migraties: een release moet draaien op
  het schema van de release ervoor en andersom. Nieuwe parameters van een functie
  krijgen een default; oude signaturen verdwijnen pas één release later, nadat de
  langste tijd dat de offline wachtrij van een telefoon iets bewaart verstreken is. Zie
  ook `CLAUDE.md` en de PR-template.
- De database terugzetten naar een oudere stand (restore, of een eigenaar die rijen
  weghaalt) ziet de nachtelijke ketencontrole niet: er is geen extern ankerpunt (ADR
  017, `docs/runbooks/integrity.md`).
- Automatisch: als de healthcheck na een deploy faalt, zet de workflow zelf de vorige
  tag terug (alleen de image; de migraties zijn dan al toegepast).
- Met de hand: **Actions → Rollback → Run workflow**. Kies bij "Use workflow from" de
  **nieuwste** tag en vul bij "tag" de release in waar je naar terug wilt. Laat je dat
  leeg, dan wordt het de release die vóór de huidige draaide (`~/cloxa/PREVIOUS_TAG`).
  Na goedkeuring wisselt de workflow de image, controleert hij `/healthz` en zet hij de
  huidige release terug als dat mislukt. De database blijft ongemoeid.
- Ging je terug naar een release van vóór 28 december 2026? Dan geeft een export die de
  nieuwere release maakte met een dienst zonder stop een fout bij CSV en controlebestand
  (JSON werkt), tot je weer vooruit gaat. Een vrije dag die iemand in die tijd opslaat,
  wordt een nieuw weekrooster: kijk die na.
- Start voor een rollback **niet** de deploy-workflow vanaf een oude tag: die stopt bij
  `supabase db push`, omdat de database al nieuwere migraties heeft.
- De image van de huidige en van de vorige release blijven altijd op de server staan.
  Een oudere haalt de workflow uit GHCR.
- Is GitHub zelf niet bereikbaar? Dan op de VPS, met een image die er nog staat:
  `cd ~/cloxa && TAG=$(cat PREVIOUS_TAG) docker compose -f deploy/docker-compose.yml up -d`.
- Controleer na elke deploy en rollback met de hand: `/healthz`, inloggen op `/login`,
  en klokken in `/app` en op de kiosk.
- Wijzig je `~/cloxa/.env.production`? Die wordt pas gelezen bij het opnieuw aanmaken
  van de container: draai `docker compose -f deploy/docker-compose.yml up -d` (met
  `TAG`, zie `~/cloxa/CURRENT_TAG`) en controleer daarna `/healthz` en `/login`.

## 8. Logs

- App: `docker compose -f ~/cloxa/deploy/docker-compose.yml logs app`
- Caddy zelf (fouten zoals een 502, met dezelfde filter: geen IP's of query strings):
  `docker compose -f ~/cloxa/deploy/docker-compose.yml logs caddy`
- Caddy (toegang, zonder IP's/query strings/cookies): het logbestand zit in het
  `caddy_data`-volume, niet direct in `~/cloxa`. Lees het zo:
  `docker compose -f ~/cloxa/deploy/docker-compose.yml exec caddy tail -n 50 /data/access.log`
  (bestanden worden bij 10 MB gedraaid, 5 bewaard, hoogstens 30 dagen).

## 9. Go-live checklist

- [ ] **Juridische teksten klaar:** `LEGAL_STATUS` staat op `"final"` (na controle door
      een jurist), `COMPANY` is ingevuld en er staat nergens nog "[in te vullen]"
      (`packages/i18n/src/legal.ts`). De deploy weigert anders. Alleen voor een besloten
      preview op een ander adres dan `cloxa.app` bestaat er een schakelaar
      (`closed_preview`, bij het starten met de hand)
- [ ] De database is leeg begonnen: geen demobedrijf (`pnpm ops activate` weigert dan)
- [ ] Supabase-project geüpgraded naar **Pro** vóór er echte personeelsdata in komt
- [ ] Een backup-restore geoefend (Supabase → Database → Backups; zie
      `docs/runbooks/restore.md`)
- [ ] Alle waarden uit de tabel in §3 gecontroleerd, ook de Auth-limieten en de
      sessielimiet
- [ ] Alle zes de taken staan in `cron.job` (de deploy controleert dit) en zijn de nacht
      erna gelukt: `cloxa-retention`, `cloxa-anonymise-closed`, `cloxa-purge-closed`,
      `cloxa-integrity-step`, `cloxa-integrity` en `cloxa-purge-attempts` (zie §6)
- [ ] `https://cloxa.app/healthz/diep` geeft `{"status":"ok"}` (pas na de eerste nacht)
- [ ] Een externe pinger bewaakt `/healthz` én `/healthz/diep` en mailt de eigenaar; de
      mail is één keer getest (zie "Alarmen" hieronder)
- [ ] De environments `production` (reviewer, `v*`) en `production-build` (`v*`) staan
      goed en er zijn geen gewone repository secrets meer (zie §5)
- [ ] Het pakket `cloxa-web` in GHCR is privé
- [ ] De browsertests (Actions → Browser tests) zijn groen op de commit van de release
- [ ] De workflow Rollback één keer geoefend, zodra er twee releases zijn
- [ ] Beslist over een tweede back-up (`docs/runbooks/backup-copy.md`)
- [ ] De uitgebreide HQ-check hieronder gedaan
- [ ] `securityheaders.com` en SSL Labs (`ssllabs.com/ssltest`) beide op A/A+
- [ ] `https://cloxa.app/.well-known/cloxa-export-keys.json` geeft de juiste publieke
      sleutel terug (ook na een sleutelwissel: oude sleutels in `EXPORT_VERIFY_KEYS`,
      zodat bestaande exports, v1 en v2, blijven verifiëren)
- [ ] Getest op de toestellen uit "Minimale toestellen" hieronder
- [ ] Pas **daarna, en alleen als je zeker bent**: HSTS preload aanvragen
      (`hstspreload.org`) — dit is moeilijk terug te draaien

## 10. Een klant activeren

Zelf aanmelden staat uit: bedrijven vragen een pilot aan op `cloxa.app/aanvragen` en jij
zet ze klaar met de operator-CLI. Er is bewust geen web-beheerpaneel.

1. **Bekijk de aanvragen:** `pnpm ops requests`. Ze blijven 12 maanden bewaard en worden
   dan automatisch verwijderd.
2. **Controleer de aanvrager** (bel of mail zelf, zoek het ondernemingsnummer op).
   **Verwerkersovereenkomst:** die onderteken je met de klant **buiten de app**, vóór je
   `pnpm ops activate` draait. De app houdt dit niet bij; bewaar het getekende exemplaar
   zelf. De teksten op de site zijn concept.
3. **Wijs af of activeer.** Voor productie zet je de gegevens in een bestand buiten git,
   bv. `.env.ops` in de hoofdmap (alle `.env.*` staan in `.gitignore`), met
   `NEXT_PUBLIC_SUPABASE_URL` en `SUPABASE_SECRET_KEY` van het productieproject.
   - Eerst zonder `--confirm`: het commando toont wat het gaat doen en wijzigt niets.
   - Activeren:
     `pnpm ops activate <aanvraag-id> --site "Naam van de eerste locatie" --confirm --env-file ../../.env.ops`
     (het pad is relatief aan `apps/web`; `--site` mag weg, dan heet de locatie zoals de
     organisatie). Met `--name "Juiste naam"` verbeter je de organisatienaam; die kan
     later nog niet in de app aangepast worden.
   - Afwijzen: `pnpm ops reject <aanvraag-id> --confirm --env-file ../../.env.ops`.
   - Wissen op verzoek van de aanvrager:
     `pnpm ops forget-request <aanvraag-id> --confirm --env-file ../../.env.ops` (zie
     `docs/runbooks/operator.md`, ook over back-ups).
4. Voor iets anders dan je lokale stack toont het commando de host en vraagt het je die
   over te typen. Zo activeer je nooit per ongeluk op het verkeerde project.
5. Bij activeren maakt het commando de organisatie en de eerste locatie aan, maakt het
   de contactpersoon eigenaar en mailt het die een Nederlandstalige uitnodiging, ook als
   dat e-mailadres al een login heeft. De knop in de mail werkt 10 minuten; daarna
   vraagt de eigenaar op de inlogpagina zelf een code. Bij de eerste keer stelt de
   eigenaar zijn beveiligingsapp in. Ging de mail niet weg of is ze kwijt:
   `pnpm ops resend-owner <organisatie-id> --confirm --env-file ../../.env.ops`.

De sleutel wordt nooit getoond. Bewaar het `.env.ops`-bestand veilig en gebruik het
alleen op je eigen machine.

### Beveiligingsapp wissen (telefoon kwijt)

Is de enige beveiligingsapp van een eigenaar, admin of manager weg? Dan kan die persoon
niet meer inloggen. Wis de apps met:

`pnpm ops reset-mfa <e-mailadres> --confirm --env-file ../../.env.ops`

- Eerst zonder `--confirm`: het commando toont hoeveel apps er zijn, in hoeveel
  organisaties de login lid is (met de rollen, zonder namen) en wat er gebeurt.
- Het wist alle beveiligingsapps van die login en meldt de persoon overal af (in elke
  organisatie waar die lid van is), allemaal in één database-stap: het lukt helemaal of
  niet. In elke zo'n organisatie komt een regel in het activiteitenlog
  (`auth.mfa_reset`, zonder e-mailadres). Is de login nergens lid, dan is er geen
  organisatie om in te loggen en meldt het commando dat er geen regel komt.
- Toegangstokens die al uitgegeven zijn, blijven nog tot 1 uur geldig: ook na "Overal
  afmelden" in Cloxa. De ververstokens en sessies zijn wel meteen weg.
- Voor iets anders dan je lokale stack typ je de host over, net als bij activeren.
- Controleer eerst zelf wie je aan de lijn hebt (bel terug op een bekend nummer): wie
  dit doet omzeilt de tweede stap. De persoon logt daarna in met een e-mailcode en stelt
  meteen een nieuwe beveiligingsapp in.

### Einde dienst (organisatie sluiten)

`pnpm ops close-org <organisatie-id> --name "Exacte naam" --confirm --env-file ../../.env.ops`
schorst iedereen behalve eigenaars en beheerders, trekt de kiosken in en maakt de
organisatie alleen-lezen. Eigenaar en beheerders kunnen daarna nog 30 dagen lezen en
exporteren. Stappen, controles en volledig wissen:
`docs/runbooks/close-organization.md`.

## Exportsleutel vervangen

De exports zijn ondertekend; de publieke sleutel staat op
`https://cloxa.app/.well-known/cloxa-export-keys.json`.

1. Maak een nieuw sleutelpaar (zie de node-eenregelaar in
   `deploy/env.production.example`) en kies een nieuw `EXPORT_SIGNING_KEY_ID` (bv.
   `2027-01`).
2. Zet de **oude publieke sleutel** (JWK) met zijn oude id in `EXPORT_VERIFY_KEYS`
   (JSON-lijst van `{"kid": "...", "publicKeyJwk": {...}}`), anders verifiëren eerdere
   exports niet meer (`/ops/export_integrity` met `unknown_key`).
3. Zet `EXPORT_SIGNING_KEY` en `EXPORT_SIGNING_KEY_ID` op de nieuwe waarden en draai
   `docker compose -f deploy/docker-compose.yml up -d` (zie §7).
4. Controleer `/.well-known/cloxa-export-keys.json`: de nieuwe en de oude sleutel staan
   erin. Download een nieuwe export en een oude en verifieer ze.

## Minimale toestellen

Web eerst: het pilootdoel is actuele desktopbrowsers (Chrome, Edge, Firefox, Safari).
Telefoons en tablets werken naar best vermogen; oudere toestellen volgen later, met een
vriendelijke melding op toestellen die te oud zijn. Er is geen harde ondergrens voor de
pilot.

## Monitoring via Sozially HQ

Cloxa stuurt serverfouten (alleen server-side, geen browsercode) naar Sozially HQ. Er
gaat geen persoonsdata mee: alleen de route (bijvoorbeeld `/manage/medewerker/[id]`), de
methode, de foutnaam, een opgeschoonde korte melding en een foutcode.

1. **Site toevoegen in HQ**: Clients → site `cloxa.app`, monitor aan, status live, host
   `vps`, controlepad `/healthz`.
2. **Variabelen in `~/cloxa/.env.production`**: `HQ_EVENTS_URL` (eindigt op
   `/api/events/cloxa`) en `HQ_EVENTS_SECRET` (minstens 32 tekens; dezelfde waarde als
   `HQ_CLOXA_SECRET` in HQ). Zet ze allebei of geen van beide. De URL is `https`, of
   `http` alleen voor localhost of een privénetwerk (tailnet). De container moet HQ
   kunnen bereiken (tailnet-URL of de docker-hostgateway): controleer dit bij de deploy
   met een testfout. Zonder deze variabelen doet de app niets. Bereikbaarheid vanuit de
   container, op de VPS (zonder geheim; `401` of `400` is goed, dat betekent dat HQ
   bereikbaar is en het verzoek afwijst; een time-out of verbindingsfout niet):

   ```
   docker compose -f ~/cloxa/deploy/docker-compose.yml exec app node -e "fetch(process.env.HQ_EVENTS_URL,{method:'POST'}).then(r=>console.log(r.status)).catch(e=>console.log('fout',e.cause?.code??e.message))"
   ```

3. **Afgehandelde storingen**: ook fouten die de app zelf opvangt, komen in HQ als
   `job_failed` met route `/ops/<soort>` en alleen de foutcode als foutnaam (maximaal 10
   per minuut, los van de serverfouten). Nooit een id, e-mailadres of IP-adres.
   - `/ops/otp_request`: een inlogmail ging niet weg (bv. `over_email_send_rate_limit`:
     verhoog de mail-limiet in Supabase Auth).
   - `/ops/invite_delivery`: een uitnodigingsmail ging niet weg. Bij de mail-limiet
     blijft de uitnodiging open en kan de leidinggevende later "Opnieuw versturen".
   - `/ops/export_integrity`: een opgeslagen export kwam niet door de controle (`hash`,
     `signature` of `unknown_key`). `unknown_key` betekent bijna altijd dat een oude
     sleutel na een sleutelwissel ontbreekt in `EXPORT_VERIFY_KEYS`; de serverlog
     (`export_integrity_failed`) noemt de sleutel-id. Zet die sleutel terug.
   - `/ops/pilot_mail`: de melding van een pilotaanvraag ging niet weg (SMTP-code).
   - `/ops/turnstile`: Cloudflare Turnstile op het aanvraagformulier gaf geen antwoord.
   - `/ops/chain_integrity`: een eigenaar controleerde de ketens en `chain_clock` of
     `chain_audit` was gebroken. Neem contact op met de klant.

## Alarmen: een pinger van buitenaf

Een controle op de server zelf ziet niet dat de hele server uitvalt, en `/healthz` kijkt
bewust niet naar de database. Zet daarom een externe uptime-check met e-mailmelding op
**twee** adressen (elke 5 minuten, verwacht status 200):

- `https://cloxa.app/healthz`: draait de app?
- `https://cloxa.app/healthz/diep`: antwoordt de database, en zijn alle zes de geplande
  taken op tijd gelukt, ook voor elke organisatie apart? Het antwoord is alleen
  `{"status":"ok"}` (200) of `{"status":"fout"}` (503) en wordt een minuut onthouden. De
  dagelijkse taken mogen hoogstens 26 uur oud zijn, die van elk uur hoogstens 3 uur.

In de eerste nacht na de eerste deploy (en na een restore) is `/healthz/diep` rood tot
elke taak één keer gelukt is, uiterlijk rond 05:00 UTC. Blijft of wordt hij rood, kijk
dan in de SQL-editor van Supabase:

```sql
select job.jobname, job.active, run.status, run.start_time, run.return_message
from cron.job as job
left join lateral (
  select * from cron.job_run_details as detail
  where detail.jobid = job.jobid order by detail.runid desc limit 1
) as run on true
order by job.jobname;

select organization_id, action, created_at from public.audit_log
where action in ('organization.retention_failed', 'organization.anonymise_failed',
                 'organization.purge_failed')
order by created_at desc limit 20;
```

- Antwoordt de SQL-editor zelf niet, dan staat het project stil of is er een storing bij
  Supabase.
- Een rij van na de laatste run in de tweede lijst betekent: de taak liep, maar mislukte
  voor die organisatie. De reden (SQLSTATE) staat in de Postgres-logs van Supabase.
- Het alarm gaat vanzelf uit na de volgende geslaagde run.

De ketencontrole (ADR 017) loopt elke nacht in stappen (`cloxa-integrity-step`, van 3
tot 5 uur UTC). Om 05:00 UTC geeft `cloxa-integrity` het resultaat: een gebroken,
ingekorte of niet gecontroleerde keten laat die job mislukken (`status = 'failed'`, de
ids staan in `return_message`). Kijk er minstens wekelijks naar:
`select run.status, run.start_time, run.return_message from cron.job_run_details as run join cron.job as job using (jobid) where job.jobname = 'cloxa-integrity' order by run.start_time desc limit 7;`
De deploy draait dezelfde controle na de migraties (stap "Verify hash chains") en stopt
vóór de containerwissel als een keten niet klopt. Het token in `SUPABASE_ACCESS_TOKEN`
moet SQL op het project mogen uitvoeren (`database_write`).

## Wat nog ontbreekt

- Monitoring: serverfouten naar HQ is gebouwd (zie "Monitoring via Sozially HQ") en
  `/healthz/diep` ook; nog te doen: de HQ-site aanmaken, de variabelen op de VPS zetten
  en de externe pinger opzetten (zie "Alarmen").
- Een tweede back-up buiten Supabase: beslissing van de eigenaar, zie
  `docs/runbooks/backup-copy.md`.
- Een externe pentest, voordat er echte klantdata op staat.
