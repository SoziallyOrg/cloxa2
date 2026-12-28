# Een tweede kopie van de database (voorstel)

**Status: nog niet aan.** De eigenaar besliste op 2026-12-10: alleen de back-ups van
Supabase, geen tweede kopie. Dit document is er om dat opnieuw te kunnen beslissen.

## Waarom

De dagelijkse back-ups (7 dagen) zitten **in hetzelfde Supabase-project** als de
database. Wordt het project gewist, het account geblokkeerd of overgenomen, dan zijn de
gegevens en alle back-ups samen weg. Registraties moeten jaren bewaard blijven.

## Voorstel

Een versleutelde dump op onze eigen VPS bij Hostinger, in de EU. Dat is een andere
leverancier dan Supabase en geen nieuwe dienst. Beter nog, later: ook een kopie in
opslag van een derde Europese partij, want de VPS draait ook de app.

- **Versleuteld** met `age` en een publieke sleutel. De privésleutel staat **niet** op
  de server en niet in GitHub: bewaar hem in de wachtwoordkluis en één keer op papier.
  Zonder die sleutel is de kopie waardeloos.
- **Bewaartermijn: 7 dagen**, net als bij Supabase. De server ruimt zelf op
  (`/etc/tmpfiles.d/cloxa-backups.conf`, gezet door het bootstrap-script), ook als er
  geen deploy meer komt. Langer bewaren betekent dat gewiste gegevens langer blijven
  bestaan: doe dat niet zonder de teksten hieronder aan te passen.
- De dump bevat de schema's `public`, `private`, `auth` en de lijst van migraties. Niet:
  de `cron`-taken, de instellingen van Supabase Auth en de geheimen van de app.

## Aanzetten

1. Op je eigen computer: `age-keygen -o cloxa-backup.key` (zie `age-encryption.org`).
   Bewaar het bestand zoals hierboven; de publieke sleutel begint met `age1`.
2. Draai het bootstrap-script opnieuw op de VPS ([deploy.md](../deploy.md) §1): dat zet
   `age`, de map en de opruimregel klaar.
3. **Vóór elke migratie** (al ingebouwd in de deploy): zet in GitHub de variabelen
   `BACKUP_AGE_RECIPIENT` (de publieke sleutel) en `SUPABASE_POOLER_HOST` (Supabase →
   Connect → Session pooler, alleen de hostnaam). Mislukt de dump, dan stopt de deploy
   vóór de migraties. Zonder de variabelen geeft de deploy alleen een waarschuwing.
4. **Elke nacht** (nog niet gebouwd): een systemd-timer op de VPS die
   `deploy/scripts/dump-database.sh` draait, na 03:00 UTC (dan zijn de nachtelijke taken
   klaar). Daarvoor moet het databasewachtwoord op de server staan, in een bestand dat
   alleen de timer leest. Maak daar liefst een aparte databasegebruiker voor die alleen
   kan lezen. Laat de timer bij succes een externe pinger aanroepen, zodat het opvalt
   als de kopie uitblijft.

De dumps staan in `/var/backups/cloxa` op de VPS.

## Terugzetten oefenen

Doe dit bij het aanzetten en daarna elk half jaar. **Nooit op productie.** De dump bevat
echte gegevens: oefen op een leeg, tijdelijk Supabase-project in Frankfurt en wis dat
project en de bestanden daarna.

1. Haal het nieuwste bestand op met `scp` en ontsleutel het:
   `age -d -i cloxa-backup.key -o cloxa.dump <bestand>.dump.age`.
2. Kijk wat erin zit: `pg_restore --list cloxa.dump` (Postgres 17).
3. Zet hem terug in het lege project. Supabase heeft daar al een schema `auth`: pas
   eerst de migraties toe en zet dan alleen de gegevens terug
   (`pg_restore --data-only`). De triggers van de hashketens moeten daarbij uit staan,
   anders krijgen de rijen nieuwe hashes. Schrijf bij de eerste oefening de exacte
   commando's hier op: **dit is nog niet uitgeprobeerd**.
4. Draai `supabase/snippets/verify_all_chains.sql`: alle ketens moeten kloppen.
5. Noteer de datum, de duur en wat opviel.

## Welke teksten dan moeten veranderen

Een tweede kopie verandert wat we beloven. Pas dit aan **vóór** je haar aanzet, en laat
het nakijken met de andere juridische teksten:

- Privacyverklaring en verwerkersovereenkomst (`packages/i18n/src/legal.ts`): Hostinger
  bewaart dan ook een versleutelde kopie van de database, niet alleen de server waarop
  de app draait. De zin over back-ups "bij de databaseleverancier" klopt dan niet meer
  alleen. Verhoog `DPA_VERSION` en meld het klanten die al getekend hebben.
- `docs/dpia-input.md` (partijen en bewaartermijnen) en `docs/security.md` ("no second
  copy").
- `docs/runbooks/close-organization.md`, `operator.md` en `restore.md`: daar staat dat
  we geen extra kopie maken. Na een verzoek tot wissen staan de gegevens ook hier nog
  hoogstens 7 dagen.
