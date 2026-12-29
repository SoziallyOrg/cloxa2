# Operator: aanvragen activeren en wissen

Alles hier draait met `pnpm ops` op jouw eigen machine (zie `docs/deploy.md` §10 voor de
opzet en het `.env.ops`-bestand). Elk commando toont eerst wat het gaat doen en wijzigt
pas iets met `--confirm`. Voor iets anders dan je lokale stack typ je de host over.

## Melding van een nieuwe aanvraag

De mail aan de operator bevat geen persoonsgegevens: alleen bedrijf, grootte, sector en
het aanvraag-id (eigenaarsbeslissing 2026-12-10). De contactgegevens lees je met
`pnpm ops requests`. Zo staat er geen kopie in je mailbox die de bewaartermijn van 12
maanden overleeft.

## Activeren met de juiste naam

`pnpm ops activate <aanvraag-id> [--name "Officiële naam"] [--site "Eerste locatie"] --confirm --env-file ../../.env.ops`

- `--name` verbetert de organisatienaam voor je activeert (typfouten uit het formulier).
  Zonder `--name` wordt het de bedrijfsnaam uit de aanvraag. Tussen 1 en 200 tekens.
- De eerste locatie krijgt dezelfde naam, tenzij je `--site` meegeeft.
- De naam later aanpassen kan nog niet in de app (uitgesteld): doe het dus nu goed. Kijk
  eerst zonder `--confirm` na wat er gaat gebeuren.

## Uitnodiging opnieuw sturen naar een eigenaar

`pnpm ops resend-owner <organisatie-id> --confirm --env-file ../../.env.ops`

- `activate` werkt maar één keer per aanvraag en toont daarna het organisatie-id. Zegt
  het commando dat de mail **niet** verstuurd is, of vindt de eigenaar ze niet, gebruik
  dan `resend-owner`.
- Het werkt alleen zolang de eigenaar nog nooit inlogde en de organisatie open is. De
  mail gaat altijd naar het adres van de login, nooit naar een ander.
- De eigenaar heeft de mail niet echt nodig: op de inlogpagina een code vragen met
  hetzelfde e-mailadres werkt ook, zonder einddatum.

## Wissen op verzoek (recht op gegevenswissing)

Vraagt een aanvrager om zijn gegevens te wissen (of trekt hij zijn toestemming in), dan
verwijder je de aanvraag volledig, ongeacht de status (open, afgewezen of geactiveerd).
Het commando wist alleen het aanvraagrecord, niets anders:

`pnpm ops forget-request <aanvraag-id> --confirm --env-file ../../.env.ops`

- Zonder `--confirm` toont het commando alleen bedrijfsnaam en status, nooit
  contactgegevens. Zoek het id op in de melding of met `pnpm ops requests` (toont alleen
  open aanvragen). Van een afgewezen of geactiveerde aanvraag zoek je het id op
  e-mailadres in de Supabase SQL-editor:
  `select id, company_name, status from private.pilot_requests where email = lower('<e-mailadres>');`.
- Het wist de hele rij (contactpersoon, e-mail, telefoon, bericht, ondernemingsnummer).
  Er komt bewust geen regel in het activiteitenlog: dat log hoort bij een organisatie,
  en een open of afgewezen aanvraag heeft er geen.
- Is de aanvraag al geactiveerd, dan blijft de organisatie bestaan. De gegevens van die
  persoon als klant (login, medewerkerrecord, registraties) wist dit commando niet: die
  vallen onder de gewone regels voor klantgegevens (uit dienst, anonimiseren). Een
  wisverzoek daarover behandel je als klantverzoek.
- Zoek ook in je mailbox: oude meldingen van vóór 2026-12-11 bevatten nog naam, e-mail
  en telefoon. Verwijder die mails voor dezelfde persoon.
- Houd zelf een kort register bij van wie wanneer een wisverzoek deed (aanvraag-id en
  datum, geen persoonsgegevens) en antwoord de aanvrager dat het gewist is.

### Back-ups

Supabase Pro bewaart de dagelijkse back-ups 7 dagen en wij maken geen extra kopie. De
gewiste aanvraag staat dus nog tot 7 dagen in oudere back-ups, en verdwijnt daar
vanzelf. Zeg dat ook zo tegen de aanvrager. Wordt er binnen die 7 dagen een restore
gedaan (`docs/runbooks/restore.md`), dan komt de aanvraag terug: draai na de restore
`forget-request` opnieuw voor elk id uit je register van de laatste 7 dagen.

## Einde dienst: organisatie sluiten

Zie [close-organization.md](close-organization.md): eerst exporteren, dan
`pnpm ops close-org`, dan 30 dagen alleen lezen en exporteren, dan anonimiseren.
