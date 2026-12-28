# Cloxa live zetten — stappenplan

Voor de VPS, DNS, Supabase en de eerste deploy. Geen devops-voorkennis nodig; volg de
stappen in volgorde. Details staan in commentaar in `deploy/*` en `Dockerfile`.

## 1. VPS bij Hostinger

- Kies een datacenter **in de EU** (bv. Frankfurt/Amsterdam), Ubuntu 24.04 LTS.
- Log in via SSH als root en draai het bootstrap-script:
  `ssh root@<ip> 'bash -s' < deploy/scripts/bootstrap-vps.sh`
- Dit installeert Docker, maakt een `cloxa`-gebruiker, zet de firewall (ufw) op alleen
  22/80/443, zet fail2ban en automatische beveiligingsupdates aan, en zet
  wachtwoord-login voor SSH uit.
- **Belangrijk:** het script sluit aan het eind je wachtwoord-toegang af. Houd de
  huidige SSH-sessie open en open een **tweede** sessie om te checken dat je nog kunt
  inloggen (met SSH-key, als `cloxa`-gebruiker) voordat je de eerste sluit.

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
| Auth → Email → OTP                                        | lengte **6**, geldigheid **600** seconden                                                                                                                                                                                                                                                                                                                                                                 |
| Auth → Email Templates                                    | plak de HTML uit `supabase/templates/*.html` en vul ook het onderwerp in (anders blijft het Engelse standaardonderwerp): Invite: `Je bent uitgenodigd voor Cloxa`; Magic link (ook de uitnodiging): `{{ if eq .RedirectTo "cloxa://uitnodiging" }}Je bent uitgenodigd voor Cloxa{{ else }}Je inlogcode voor Cloxa{{ end }}`; MFA factor enrolled: `Nieuwe beveiligingsapp gekoppeld aan je Cloxa-account` |
| Auth → Email Templates → Notifications                    | **MFA factor enrolled** aan (sjabloon `mfa_factor_enrolled_notification.html`)                                                                                                                                                                                                                                                                                                                            |
| Auth → SMTP Settings                                      | Hostinger SMTP: host, poort 465/587, gebruikersnaam, wachtwoord, afzender op `cloxa.app`                                                                                                                                                                                                                                                                                                                  |
| Auth → Rate Limits → Rate limit for sending emails        | **200 tot 300 per uur** (standaard met eigen SMTP is 30). Uitnodigingen en inlogcodes delen dit budget, dus onboardingdag en maandagochtend lopen anders vast                                                                                                                                                                                                                                             |
| Auth → Rate Limits → Rate limit for sign-ups and sign-ins | **100 tot 150 per 5 minuten**, nooit verlagen                                                                                                                                                                                                                                                                                                                                                             |
| Auth → Rate Limits → Rate limit for token verifications   | **100 tot 150 per 5 minuten**, nooit verlagen                                                                                                                                                                                                                                                                                                                                                             |
| Auth → Sessions → Time-box user sessions                  | **720 uur** (Pro). Zonder dit verlopen sessies van medewerkers nooit (ADR 002 gaat uit van 30 dagen)                                                                                                                                                                                                                                                                                                      |
| Auth → Attack Protection → Captcha                        | **uit**. De app controleert Turnstile zelf, alleen op het aanvraagformulier. Zet je dit aan, dan werkt inloggen niet meer                                                                                                                                                                                                                                                                                 |
| Auth → MFA                                                | **TOTP** aan                                                                                                                                                                                                                                                                                                                                                                                              |
| Settings → Database → SSL Configuration                   | **Enforce SSL on incoming connections** aan                                                                                                                                                                                                                                                                                                                                                               |
| Settings → Data API → Max rows                            | **1000** (de standaard), nooit lager. De app leest lange lijsten in stukken van 1000; staat dit lager, dan vallen er regels weg zonder foutmelding                                                                                                                                                                                                                                                        |

Waarom de limieten ruim moeten: de app praat met Supabase vanaf de server, dus alle
gebruikers delen het IP-adres van de VPS en delen de limieten per IP. Wij sturen bewust
geen gebruikers-IP's door; we verhogen dus de limieten. De app heeft zelf per
e-mailadres en per IP een eigen begrenzing (ADR 003).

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

Onder repository Settings:

- **Secrets** (Settings → Secrets and variables → Actions → Secrets):
  `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF`, `VPS_HOST`,
  `VPS_USER`, `VPS_SSH_KEY` (privésleutel, alleen voor deploys), `VPS_KNOWN_HOSTS`
  (uitvoer van `ssh-keyscan <vps-ip>` vooraf gecontroleerd).
- **Variables** (zelfde scherm, tab Variables — geen geheimen, publieke waarden):
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
  `CLOXA_SITE_URL=https://cloxa.app`.
- **Secret** `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: `openssl rand -base64 32`. Eén keer
  aanmaken en daarna nooit wijzigen: bij een andere sleutel kunnen pagina's die vóór een
  deploy geopend waren niet meer klokken. De workflow stopt als hij ontbreekt.
- **Environment** `production` (Settings → Environments): voeg minstens één verplichte
  reviewer toe. Zonder goedkeuring draait `supabase db push` niet.
- **Image-registry (GHCR):** de deploy-job logt op de VPS in met zijn eigen korte
  `GITHUB_TOKEN` (alleen lezen, vervalt als de job eindigt) en logt daarna weer uit. Er
  staat dus geen blijvend token op de server. Het pakket hoeft niet publiek te zijn; dat
  mag wel, maar is niet nodig.

## 6. Eerste deploy

- Tag een release: `git tag v0.1.0 && git push origin v0.1.0` — of start de workflow
  handmatig (Actions → Deploy → Run workflow).
- De workflow controleert dat de tag op `main` staat en dat CI geslaagd is, bouwt en
  pusht de image naar GHCR, wacht op goedkeuring, past de migraties toe en deployt
  daarna over SSH.
- Volg de run in de Actions-tab. Na afloop: check `https://cloxa.app/healthz`.
- De app controleert zijn `.env.production` bij het opstarten. Staat er iets fout in,
  dan stopt de container met een regel "Invalid runtime config, check: <namen>" (nooit
  de waarden) en faalt de healthcheck; de vorige versie blijft dan draaien.

### Na de eerste `db push`: controleer de bewaartermijn-job

De migratie zet de dagelijkse job alleen aan als `pg_cron` beschikbaar is; anders staat
er alleen een melding in de uitvoer. Controleer dat in de SQL-editor van Supabase:

```sql
select jobname, schedule from cron.job;
```

Verwacht: `cloxa-retention` (`15 1 * * *`), `cloxa-anonymise-closed` (`45 1 * * *`,
gesloten organisaties na 30 dagen: namen weg), `cloxa-purge-closed` (`0 2 * * *`, na een
jaar alles wissen), `cloxa-integrity` (`30 2 * * *`, controle van de hashketens,
ADR 017) en `cloxa-purge-attempts` (`0 * * * *`). Na een dag:

```sql
select status, start_time from cron.job_run_details order by start_time desc limit 5;
```

Verwacht: `succeeded`. Ontbreekt `cloxa-retention`, zet dan `pg_cron` aan (Database →
Extensions) en plan hem met de hand (één keer):

```sql
select cron.schedule('cloxa-retention', '15 1 * * *', 'select private.run_retention()');
select cron.schedule('cloxa-anonymise-closed', '45 1 * * *', 'select private.run_org_anonymisation()');
select cron.schedule('cloxa-purge-closed', '0 2 * * *', 'select private.run_org_purge()');
select cron.schedule('cloxa-integrity', '30 2 * * *', 'select private.run_integrity_check()');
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
- Handmatig: op de VPS,
  `cd ~/cloxa && TAG=<vorige-tag> docker compose -f deploy/docker-compose.yml up -d`.
- Controleer na elke deploy en rollback met de hand: `/healthz`, inloggen op `/login`,
  en klokken in `/app` en op de kiosk.
- Wijzig je `~/cloxa/.env.production`? Die wordt pas gelezen bij het opnieuw aanmaken
  van de container: draai `docker compose -f deploy/docker-compose.yml up -d` (met
  `TAG`, zie `~/cloxa/CURRENT_TAG`) en controleer daarna `/healthz` en `/login`.

## 8. Logs

- App: `docker compose -f ~/cloxa/deploy/docker-compose.yml logs app`
- Caddy (toegang, zonder IP's/query strings/cookies): het logbestand zit in het
  `caddy_data`-volume, niet direct in `~/cloxa`. Lees het zo:
  `docker compose -f ~/cloxa/deploy/docker-compose.yml exec caddy tail -n 50 /data/access.log`
  (bestanden worden bij 10 MB gedraaid, 5 bewaard, hoogstens 30 dagen). Of
  `docker compose logs caddy`.

## 9. Go-live checklist

- [ ] Supabase-project geüpgraded naar **Pro** vóór er echte personeelsdata in komt
- [ ] Een backup-restore geoefend (Supabase → Database → Backups; zie
      `docs/runbooks/restore.md`)
- [ ] Alle waarden uit de tabel in §3 gecontroleerd, ook de Auth-limieten en de
      sessielimiet
- [ ] `cloxa-retention`, `cloxa-anonymise-closed` en `cloxa-purge-closed` staan in
      `cron.job` (zie §6)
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
4. **Externe controle**: de HQ-check draait op dezelfde VPS en ziet dus niet dat de hele
   VPS uitvalt. Zet daarom ook een gratis externe uptime-check (bijvoorbeeld een pinger
   met e-mailmelding) op `https://cloxa.app/healthz`.

De bewaartermijn-job (`private.run_retention`, dagelijks) en de opruimjob voor pogingen
(`private.purge_attempts`, elk uur, `cloxa-purge-attempts`) draaien in pg_cron en melden
zich niet bij HQ; controleer die via de Supabase-logs (`cron.job_run_details`).

De ketencontrole (`private.run_integrity_check`, `cloxa-integrity`, elke nacht 02:30
UTC, ADR 017) werkt hetzelfde: een gebroken of ingekorte keten laat de job mislukken
(`status = 'failed'`, de ids staan in `return_message`). Kijk er minstens wekelijks
naar:
`select run.status, run.start_time, run.return_message from cron.job_run_details as run join cron.job as job using (jobid) where job.jobname = 'cloxa-integrity' order by run.start_time desc limit 7;`
De deploy draait dezelfde controle na de migraties (stap "Verify hash chains") en stopt
vóór de containerwissel als een keten niet klopt. Het token in `SUPABASE_ACCESS_TOKEN`
moet SQL op het project mogen uitvoeren (`database_write`).

## Wat nog ontbreekt

- Controle of de bewaartermijn-job echt draait (zie §6); tot dan niet aannemen dat hij
  draait.
- Monitoring: serverfouten naar HQ is gebouwd (zie "Monitoring via Sozially HQ"); nog te
  doen: de HQ-site aanmaken, de variabelen op de VPS zetten, de externe uptime-check
  opzetten, en een melding bij een mislukte pg_cron-job.
- Een externe pentest, voordat er echte klantdata op staat.
