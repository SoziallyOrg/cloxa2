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

- Maak een nieuw project in de regio **Frankfurt (eu-central-1)**.
- Auth → URL Configuration: site URL `https://cloxa.app`, redirect URLs
  `https://cloxa.app/**`. Zet **signups uit** (Cloxa nodigt gebruikers zelf uit).
- Auth → zet de OTP/magic-link geldigheidsduur kort (bv. 10 minuten).
- Auth → Email Templates: plak de sjablonen uit `supabase/templates/*.html`.
- Auth → SMTP: vul de Hostinger SMTP-gegevens in (host, poort 465/587, gebruikersnaam,
  wachtwoord, afzenderadres op `cloxa.app`).
- Auth → zet **MFA (TOTP)** aan voor de organisatie.
- Settings → Database → Network Restrictions: beperk tot de VPS (en je eigen IP voor
  beheer), als het plan dat toelaat.
- Settings → Database → SSL: forceer SSL-only connecties.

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
- **Environment** `production` (Settings → Environments): voeg minstens één verplichte
  reviewer toe. Zonder goedkeuring draait `supabase db push` niet.

## 6. Eerste deploy

- Tag een release: `git tag v0.1.0 && git push origin v0.1.0` — of start de workflow
  handmatig (Actions → Deploy → Run workflow).
- De workflow bouwt en pusht de image naar GHCR, wacht op goedkeuring, past de migraties
  toe, en deployt daarna over SSH.
- Volg de run in de Actions-tab. Na afloop: check `https://cloxa.app/healthz`.

## 7. Rollback

- Automatisch: als de healthcheck na een deploy faalt, zet de workflow zelf de vorige
  tag terug.
- Handmatig: op de VPS,
  `cd ~/cloxa && TAG=<vorige-tag> docker compose -f deploy/docker-compose.yml up -d`.

## 8. Logs

- App: `docker compose -f ~/cloxa/deploy/docker-compose.yml logs app`
- Caddy (toegang, zonder IP's/query strings/cookies): `~/cloxa/data/access.log` op de
  server (via het `caddy_data`-volume), of `docker compose logs caddy`.

## 9. Go-live checklist

- [ ] Supabase-project geüpgraded naar **Pro** vóór er echte personeelsdata in komt
- [ ] Een backup-restore geoefend (Supabase → Database → Backups)
- [ ] `securityheaders.com` en SSL Labs (`ssllabs.com/ssltest`) beide op A/A+
- [ ] `https://cloxa.app/.well-known/cloxa-export-keys.json` geeft de juiste publieke
      sleutel terug (ook na een sleutelwissel: oude sleutels in `EXPORT_VERIFY_KEYS`,
      zodat bestaande exports, v1 en v2, blijven verifiëren)
- [ ] Pas **daarna, en alleen als je zeker bent**: HSTS preload aanvragen
      (`hstspreload.org`) — dit is moeilijk terug te draaien

## 10. Een klant activeren

Zelf aanmelden staat uit: bedrijven vragen een pilot aan op `cloxa.app/aanvragen` en jij
zet ze klaar met de operator-CLI. Er is bewust geen web-beheerpaneel.

1. **Bekijk de aanvragen:** `pnpm ops requests`. Ze blijven 12 maanden bewaard en worden
   dan automatisch verwijderd.
2. **Controleer de aanvrager** (bel of mail zelf, zoek het ondernemingsnummer op).
3. **Wijs af of activeer.** Voor productie zet je de gegevens in een bestand buiten git,
   bv. `.env.ops` in de hoofdmap (alle `.env.*` staan in `.gitignore`), met
   `NEXT_PUBLIC_SUPABASE_URL` en `SUPABASE_SECRET_KEY` van het productieproject.
   - Eerst zonder `--confirm`: het commando toont wat het gaat doen en wijzigt niets.
   - Activeren:
     `pnpm ops activate <aanvraag-id> --site "Naam van de eerste locatie" --confirm --env-file ../../.env.ops`
     (het pad is relatief aan `apps/web`; `--site` mag weg, dan heet de locatie zoals
     het bedrijf).
   - Afwijzen: `pnpm ops reject <aanvraag-id> --confirm --env-file ../../.env.ops`.
4. Voor iets anders dan je lokale stack toont het commando de host en vraagt het je die
   over te typen. Zo activeer je nooit per ongeluk op het verkeerde project.
5. Bij activeren maakt het commando de organisatie en de eerste locatie aan, nodigt het
   de contactpersoon per e-mail uit (Nederlandstalige uitnodiging) en maakt die
   eigenaar. Heeft dat e-mailadres al een login, dan krijgt die persoon geen nieuwe
   uitnodiging maar logt hij in met een e-mailcode. Bij de eerste keer stelt de eigenaar
   zijn beveiligingsapp in.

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
   met een testfout. Zonder deze variabelen doet de app niets.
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

- (Retentie draait al: `private.run_retention` via pg_cron, ADR 007.)
- Monitoring: serverfouten naar HQ is gebouwd (zie "Monitoring via Sozially HQ"); nog te
  doen: de HQ-site aanmaken, de variabelen op de VPS zetten, de externe uptime-check
  opzetten, en een melding bij een mislukte pg_cron-job.
- Een externe pentest, voordat er echte klantdata op staat.
