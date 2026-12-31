# Beveiligingsincident of datalek

Voor de operator. Kort en in volgorde. Twijfel je of iets een incident is: behandel het
als incident en noteer het in het register (stap 6).

**Termijn naar de klant: binnen 48 uur na ontdekking** (eigenaarsbeslissing 2026-12-10,
verwerkersovereenkomst §8). Ontdekking = het moment dat je redelijkerwijs weet dat
persoonsgegevens van een klant geraakt zijn. Stuur binnen die termijn wat je weet, ook
als het onvolledig is, en vul later aan.

## 1. Triage (eerste uur)

- Noteer meteen: tijdstip van ontdekking, wie het meldde, wat je zag.
- Welk soort?
  - **Vertrouwelijkheid**: iemand zag of nam gegevens die niet voor hem waren (lek van
    een sleutel, overgenomen account, fout in de toegangsregels).
  - **Integriteit**: gegevens zijn gewijzigd of een hashketen klopt niet: volg ook
    [runbooks/integrity.md](runbooks/integrity.md).
  - **Beschikbaarheid**: gegevens zijn weg of een tijd onbereikbaar, ook na een restore
    met dataverlies ([runbooks/restore.md](runbooks/restore.md)).
- Loopt het nog? Dan eerst stap 2. Welke organisaties en hoeveel mensen: stap 3.

## 2. Indammen

Wissel alleen wat (mogelijk) gelekt is. Geheimen staan in `~/cloxa/.env.production` op
de VPS (en de Supabase-sleutel ook in je `.env.ops`). Na een wijziging herstart je de
app:
`cd ~/cloxa && TAG=$(cat CURRENT_TAG) docker compose -f deploy/docker-compose.yml up -d --force-recreate app`

- `SUPABASE_SECRET_KEY`: maak een nieuwe secret key in het Supabase-dashboard (API
  keys), zet die in `.env.production` en `.env.ops`, herstart, en trek dan de oude in.
  Gebruikers merken niets.
- `AUTH_HASH_PEPPER`: nieuwe waarde met `openssl rand -base64 48`. De tellers van de
  inlogbeperking beginnen opnieuw.
- `FLOW_COOKIE_SECRET`: nieuwe waarde met `openssl rand -base64 48`. Lopende
  inlogstappen, de gekozen organisatie en de activiteitscookie vervallen; sommige mensen
  moeten opnieuw inloggen of hun organisatie opnieuw kiezen.
- `EXPORT_SIGNING_KEY` en `EXPORT_SIGNING_KEY_ID`: zie hieronder.
- `SMTP_PASSWORD`: nieuw wachtwoord bij Hostinger; ook in Supabase Auth → SMTP als het
  dezelfde mailbox is.
- `TURNSTILE_SECRET_KEY` (en `TURNSTILE_SITE_KEY`): nieuwe sleutel in Cloudflare
  Turnstile.
- `HQ_EVENTS_SECRET`: nieuwe waarde (minstens 32 tekens), dezelfde als `HQ_CLOXA_SECRET`
  in HQ.

`SUPABASE_SECRET_KEY`, `AUTH_HASH_PEPPER` en `FLOW_COOKIE_SECRET` moeten verschillend
blijven; de app start anders niet. Kijk ook na wie toegang heeft tot het
Supabase-dashboard, GitHub en de VPS (SSH-sleutels), en trek oude toegang in.

**Exportsleutel wisselen, oude publieke sleutel behouden.**

1. Kopieer vóór de wissel de huidige sleutel uit
   `https://cloxa.app/.well-known/cloxa-export-keys.json` (`kid` en `x`).
2. Voeg die toe aan `EXPORT_VERIFY_KEYS`, naast eventuele oudere:
   `[{"kid":"<oude kid>","publicKeyJwk":{"kty":"OKP","crv":"Ed25519","x":"<x>"}}]`.
3. Maak een nieuwe sleutel (node-eenregelaar in `deploy/env.production.example`) met een
   nieuwe `EXPORT_SIGNING_KEY_ID` (bv. `2027-01`), herstart.
4. Controleer dat het endpoint nu de nieuwe én de oude sleutel toont. Zo blijven oudere
   exports verifiëren. Lekte de privésleutel zelf, dan bewijst een handtekening met de
   oude `kid` vanaf het lek niets meer: vergelijk zo'n bestand met `content_sha256` in
   `public.exports`, en zeg dat aan de klant.

**Accounts.**

- Eén persoon: "Overal afmelden" (de persoon zelf, of de leidinggevende bij de
  medewerker in `/manage`), of
  `pnpm ops reset-mfa <e-mailadres> --confirm --env-file ../../.env.ops` (wist ook de
  beveiligingsapps; zie [deploy.md](deploy.md)). Bel eerst terug op een bekend nummer.
- Iedereen (alleen als het echt moet), als `postgres` in de SQL-editor:
  `delete from auth.sessions;` (ververstokens verdwijnen mee). Iedereen moet opnieuw
  inloggen, met een nieuwe e-mailcode.
- Een toegangstoken blijft na afmelden nog tot 1 uur geldig.
- Kiosktablets hebben geen login maar een koppeling: een verloren of verdachte tablet
  trekt de eigenaar of beheerder in via `/manage/meer/kiosks`.

## 3. Wie is geraakt

Als `postgres` in de SQL-editor. Het activiteitenlog bevat alleen ID's, geen namen.
Vervang de tijden door het venster van het incident (UTC).

```sql
-- Wat deed een login in het venster, in welke organisaties?
select organization_id, action, entity, entity_id, created_at
from public.audit_log
where actor_user_id = (select id from auth.users where email = lower('<e-mail>'))
  and created_at between '<van>' and '<tot>'
order by created_at;

-- Exports en downloads per organisatie in het venster.
select organization_id, action, count(*) as aantal
from public.audit_log
where action in ('export.created', 'export.downloaded', 'export.self_downloaded',
                 'export.schedule_downloaded',
                 'employee.subject_exported', 'employee.self_data_exported')
  and created_at between '<van>' and '<tot>'
group by organization_id, action
order by organization_id;

-- Welke medewerkers raakt een organisatie (aantal, geen namen)?
select count(*) as medewerkers from public.employees where organization_id = '<org-id>';
```

Gegevensverkeer zonder auditregel (bv. lezen met de secret key) zie je alleen in de
Supabase-logs (API en database): bewaar die meteen, ze blijven niet lang staan.

## 4. De klant verwittigen

Per geraakte organisatie, aan de eigenaar, schriftelijk. Alleen feiten, geen juridische
conclusies. Of en hoe de klant zelf verder meldt, laat je aan de klant.

> **Onderwerp:** Beveiligingsincident bij Cloxa – [organisatie]
>
> Beste [naam],
>
> Op [datum, uur] hebben wij een beveiligingsincident ontdekt dat gegevens van uw
> organisatie in Cloxa raakt. Dit weten we nu:
>
> 1. **Wat er gebeurde:** [korte feitelijke omschrijving; begin en einde, voor zover
>    bekend].
> 2. **Welke gegevens en welke personen:** [soorten gegevens, bv. namen, e-mailadressen,
>    prikmomenten]; ongeveer [aantal] personen en [aantal] registraties.
> 3. **Contact bij Cloxa:** [naam, e-mail, telefoon].
> 4. **Mogelijke gevolgen:** [wat er met de gegevens kan gebeuren].
> 5. **Wat we deden en nog doen:** [maatregelen, ook om gevolgen te beperken].
> 6. **Wat we nog niet weten:** [open punten]. Volgende update uiterlijk [datum].
>
> Deze informatie is bedoeld voor uw eigen beoordeling. Hebt u meer nodig, laat het ons
> weten.

Punten 1 tot 5 volgen art. 33 lid 3 AVG.

## 5. Herstellen en opvolgen

- Los de oorzaak op (fix, review, deploy), controleer de ketens met
  [`supabase/snippets/verify_all_chains.sql`](../supabase/snippets/verify_all_chains.sql).
- Stuur de klant een update bij elk nieuw feit en een afsluitende mail.

## 6. Intern register

Elk incident, ook kleine en ook als het geen datalek blijkt (naar art. 33 lid 5 AVG).
Bewaar het buiten git, op een plek die alleen jij beheert. Geen namen van medewerkers,
alleen aantallen.

| Veld          | Inhoud                                                        |
| ------------- | ------------------------------------------------------------- |
| Nummer        | `INC-2027-01`                                                 |
| Ontdekt       | datum en uur, door wie                                        |
| Wat           | feiten, soort (vertrouwelijkheid/integriteit/beschikbaarheid) |
| Geraakt       | organisaties, aantal personen en registraties (schatting)     |
| Gegevens      | soorten gegevens                                              |
| Oorzaak       | voor zover bekend                                             |
| Gevolgen      | mogelijke gevolgen                                            |
| Maatregelen   | wat en wanneer                                                |
| Klant gemeld  | datum en uur per organisatie (binnen 48 uur?)                 |
| Geen datalek? | waarom niet                                                   |
| Afgesloten    | datum                                                         |
