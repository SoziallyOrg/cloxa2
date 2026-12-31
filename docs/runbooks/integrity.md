# Integriteitsprobleem (hashketen of export)

`clock_events` en `audit_log` zijn per organisatie aan elkaar gehasht. Een keten toont
of rijen gewijzigd, weggehaald of tussengevoegd zijn; ze kan dat niet verhinderen.
Achtergrond: [security.md](../security.md), ADR [004](../decisions/004-exports.md),
[007](../decisions/007-gdpr-retention.md) en
[011](../decisions/011-export-correction-history.md).

Grens: er is geen extern ankerpunt. Een terugdraaiing of afkapping door iemand met
eigenaarsrechten op de database, of een restore naar een oudere stand, wordt niet gezien
(ADR [017](../decisions/017-integrity-checks.md)).

## Signalen

- De eigenaar ziet bij "Integriteit controleren" "Er is een probleem gevonden" met een
  ID, en neemt contact op.
- De nachtelijke job `cloxa-integrity` (ADR 017) of de deploystap "Verify hash chains"
  faalt. In `cron.job_run_details.return_message` (het deploylog toont uit privacy geen
  ids) staat per keten `breaks at <id>` (gebroken rij), `shrank from N to M rows` (keten
  korter dan bij de vorige groene run) of `was rewritten` (de vorige kop van de keten
  bestaat niet meer). `N chains were not checked` betekent dat de stappen
  (`cloxa-integrity-step`, 03:00 tot 05:00 UTC) niet liepen of niet klaar raakten: dat
  is geen breuk, maar zoek wel uit waarom. Na een mislukte deploy staat hetzelfde in
  `select organization_id, chain, problem from private.integrity_walks where problem is not null;`.
  Dezelfde controle met de hand, als `postgres`: eerst `set statement_timeout = 0;` (één
  opdracht mag anders maar 2 minuten duren), dan `select private.run_integrity_check();`
  (schrijft bij succes een basisregel in `private.integrity_checks`, nooit in
  `audit_log`). Een keten die echt korter is (bv. na een afgesproken restore) blijft
  elke nacht falen tot de oorzaak bekend is; pas daarna haal je de oude basisregels van
  die organisatie weg
  (`delete from private.integrity_checks where organization_id = '<id>';`).
- [`supabase/snippets/verify_all_chains.sql`](../../supabase/snippets/verify_all_chains.sql)
  (als `postgres`, alleen lezen) geeft een `clock_broken_id` of `audit_broken_id`, of
  `*_rows` verschilt van `*_head_length`.
- Een download weigert met een integriteitsfout; in het log staat
  `export.integrity_failed`:
  `select organization_id, entity_id, created_at, metadata from public.audit_log where action = 'export.integrity_failed' order by created_at desc;`

## Regels

- **Nooit rijen "herstellen".** Geen UPDATE, DELETE, INSERT of trigger uitzetten om een
  keten weer te laten kloppen. Verkeerde uren worden altijd een correctie (append).
- **Bevries handmatige SQL**: niemand voert nog schrijvende SQL uit, en geen deploy of
  migratie tot de oorzaak bekend is.
- **Bewaar bewijs** buiten git, met datum en uur: de uitvoer van de snippet, de gegevens
  hieronder en de Supabase-logs (database en API) van de periode, die blijven niet lang
  staan.
- Het is een incident: volg ook [incident-response.md](../incident-response.md) (klant
  binnen 48 uur).

## Keten breekt

1. **Eerste gebroken rij.** Het ID uit de snippet of het scherm is de eerste rij die
   niet klopt.
   - `select id, organization_id, employee_id, type, source, offline, server_at, occurred_at from public.clock_events where id = '<id>';`
   - `select id, organization_id, actor_user_id, action, entity, created_at from public.audit_log where id = '<id>';`
   - Geen rij gevonden? Dan is het de vastgelegde kop van de keten: rijen aan het eind
     zijn weg. Vergelijk `*_rows` met `*_head_length` en met een vorige uitvoer.
   - Bewaar de rij en de rijen ervoor en erna (zelfde organisatie, op tijd gesorteerd)
     als CSV.
2. **Staan de beveiligingen nog aan?**
   `select tgrelid::regclass, tgname, tgenabled from pg_trigger where tgrelid in ('public.clock_events'::regclass, 'public.audit_log'::regclass) and not tgisinternal;`
   `tgenabled = 'D'` betekent uitgezet: noteer dat.
3. **Recente migraties en handmatige sessies.** Rond het tijdstip van de eerste gebroken
   rij:
   - `select version, name from supabase_migrations.schema_migrations order by version desc limit 10;`
     en de deploy-runs in GitHub Actions.
   - Wie had in die periode toegang tot de SQL-editor of de databasewachtwoorden? Bekijk
     de database-logs van Supabase.
4. **De klant informeren** met wat bekend is: welke periode en hoeveel registraties, wat
   nog onderzocht wordt. Geen gissingen.
5. **Na de oorzaak**: oorzaak wegnemen (en wisselen wat gelekt is), dan opnieuw de
   snippet draaien. Een gebroken keten blijft gebroken; de nieuwe rijen ketenen gewoon
   verder. Noteer de bevindingen in het register.

Een restore kan een keten terug laten kloppen, maar kost alle klanten de gegevens van na
de backup: alleen na overleg met de klant, en volgens [restore.md](restore.md).

## Export faalt

`metadata.reason` in `export.integrity_failed`:

- **`signature` met een onbekende sleutel** (de `signing_key_id` staat niet meer in
  `https://cloxa.app/.well-known/cloxa-export-keys.json`): de oude publieke sleutel is
  na een wissel weggevallen. Zet hem terug in `EXPORT_VERIFY_KEYS`
  (`[{"kid":"<kid>","publicKeyJwk":{"kty":"OKP","crv":"Ed25519","x":"<x>"}}]`) en
  herstart de app. Geen datalek, wel noteren.
- **`signature` met een bekende sleutel**, of **`hash`** (de opgeslagen inhoud past niet
  bij de opgeslagen sha256): de exportrij is gewijzigd. Behandel het als een
  ketenincident: de stappen hierboven, met de rij uit `public.exports`.

## Postgres-upgrade (major)

Supabase zet de Postgres-versie zelf om. De ketens hangen af van hoe Postgres tijden en
tekst omzet, dus:

1. Vóór de upgrade: `verify_all_chains.sql` draaien en bewaren. Alles moet kloppen.
2. Na de upgrade, vóór de app weer schrijft: opnieuw draaien.
3. Per organisatie moeten `*_rows`, `*_head_id` en `*_head_hash` gelijk zijn en de
   gebroken ID's leeg. Zo niet: de app niet starten, bewijs bewaren, Supabase support
   contacteren en de stappen bij "Keten breekt" volgen.
