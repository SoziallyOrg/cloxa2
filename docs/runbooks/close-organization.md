# Einde dienst: een organisatie sluiten

Eigenaarsbeslissing (2026-12-10): aan het einde van de dienst sluit de operator de
organisatie. Niemand klokt dan nog, kiosken stoppen, er komen geen uitnodigingen of
wijzigingen meer bij. De **eigenaar en beheerders** blijven **30 dagen** kunnen lezen en
exporteren om hun ondertekende export te nemen. Daarna worden de gegevens anoniem
gemaakt (pakket P37; de uren blijven zonder namen bestaan zodat de ketens kloppen).
Volledig wissen gebeurt alleen op uitdrukkelijk verzoek, met de hand (onderaan).

Alles draait met `pnpm ops` op je eigen machine (zie `docs/deploy.md` §10).

## 1. Voorbereiding met de klant

1. Spreek de einddatum af. Vraag dat iedereen die offline geklokt heeft de app opent met
   internet (een registratie die nog op de telefoon staat, gaat na het sluiten verloren)
   en dat open diensten vooraf gecorrigeerd zijn.
2. De klant maakt **eerst een export** van de hele periode: per venster van maximaal 62
   dagen, ondertekend (Meer → Exports). Bewaar de bestanden bij de klant; wij houden er
   geen kopie van.
3. Controleer dat de verwerkersovereenkomst de afspraak over teruggave en wissen bevat.

## 2. Sluiten

Eerst zonder `--confirm`: het commando toont naam, aantallen (leden die geschorst
worden, kiosken, uitnodigingen, open diensten) en wijzigt niets.

`pnpm ops close-org <organisatie-id> --env-file ../../.env.ops`

Controleer de naam en de aantallen. Sluit dan echt, met de exacte naam (hoofdletters
tellen) en eventueel je naam als label:

`pnpm ops close-org <organisatie-id> --name "Exacte naam" [--by "Jouw naam"] --confirm --env-file ../../.env.ops`

Voor iets anders dan je lokale stack typ je de host over. Het commando schorst alle
leden behalve actieve eigenaars en beheerders, meldt logins af die nergens anders
werken, trekt alle kiosken en koppelcodes in, sluit openstaande uitnodigingen en zet één
regel `organization.closed` in het activiteitenlog (alleen aantallen). Er wordt niets
gewist. Een organisatie die al gesloten is, weigert het.

Terugdraaien kan niet met een commando. Per vergissing gesloten? Zet de leden met de
hand terug op `active` (de lijst staat in de back-up van vóór het sluiten), koppel de
kiosken opnieuw en haal de sluiting weg als `postgres` in de SQL-editor, in één
transactie:
`alter table public.organizations disable trigger a_refuse_when_org_closed;`, dan
`update public.organizations set closed_at = null, closed_by = null where id = '<id>';`,
dan het trigger weer aanzetten (`enable trigger`). De leden en kiosken eerst herstellen
moet óók met die trigger uit op de betreffende tabellen. Zeldzaam, liefst met een tweede
paar ogen.

## 3. De 30 dagen

- Eigenaar en beheerders loggen gewoon in en zien bovenaan een melding: gesloten op
  {datum}, downloaden kan tot {datum}. Lezen, exporteren en een inzage-export van een
  persoon kunnen; wijzigen niet (de database weigert elke schrijfactie).
- Medewerkers en leidinggevenden zien "Deze organisatie is gesloten".
- Zet de einddatum van de 30 dagen (staat in de uitvoer van het commando en in de
  melding) in je agenda.
- Na een restore van een back-up is de organisatie weer open: zie
  `docs/runbooks/restore.md` (`organization.closed` opnieuw draaien).

## 4. Na 30 dagen

Anonimiseren is pakket P37. De werklijst is
`select * from private.closed_organizations_past_grace();` (als `postgres`). Die job
moet ook de laatste eigenaar- en beheerlidmaatschappen schorsen.

## Back-ups

Supabase Pro bewaart de dagelijkse back-ups 7 dagen en wij maken geen extra kopie. Ook
na anonimiseren of wissen staan de gegevens dus nog tot 7 dagen in oudere back-ups en
verdwijnen daar vanzelf. Zeg dat tegen de klant. Een restore binnen die 7 dagen brengt
alles terug (`restore.md`): draai dan het wissen of anonimiseren opnieuw.

## Volledig wissen (alleen op uitdrukkelijk verzoek)

Normaal is anonimiseren genoeg. Wil de klant echt alles weg en is dat afgestemd, dan doe
je het met de hand, als `postgres` in de SQL-editor, in één transactie, **nadat je het
eerst op een lokale kopie geprobeerd hebt** (`supabase db reset`, zelfde
organisatiestructuur):

1. Verifieer dat de klant zijn export heeft en dat de 30 dagen voorbij zijn. Noteer het
   organisatie-id en de datum in je register (geen persoonsgegevens).
2. De tabellen zijn append-only (hash-ketens) of vergrendeld door de sluiting. Zet in de
   transactie de triggers uit met `set local session_replication_role = replica;` (lukt
   dat niet met jouw rol: `alter table <tabel> disable trigger user;` per tabel, en
   daarna weer `enable`). Dan staan ook de vreemde-sleutelcontroles uit: verwijder dus
   zelf in deze volgorde, alles `where organization_id = '<id>'`:
   `private.kiosk_pairing_codes`, `public.kiosk_devices`, `public.employee_pins`,
   `public.employee_module_data`, `public.org_modules`, `public.correction_requests`,
   `public.clock_events`, `public.schedules`, `public.exports`, `public.invitations`,
   `public.site_assignments`, `public.audit_log`, `public.employees`,
   `public.memberships`, `public.sites`, `private.hash_chain_heads`,
   `private.integrity_checks`, tot slot `public.organizations` (op `id`).
3. Logins zonder lidmaatschap in een andere organisatie verwijder je daarna via het
   Supabase-dashboard (Authentication) of met `auth.admin.deleteUser`.
4. Controleer met `supabase/snippets/verify_all_chains.sql` dat de andere organisaties
   nog kloppen, en commit pas dan.

Dit pad is bewust handwerk en niet in de app: het breekt de append-only garantie voor
één organisatie en hoort een zeldzame, bewuste beslissing te blijven.
