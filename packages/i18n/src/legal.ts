/**
 * The legal pages (`/privacy`, `/voorwaarden`, `/verwerkersovereenkomst`) as
 * data, so the app renders them with one component. Plain Dutch (B1), "je".
 *
 * While `LEGAL_STATUS` is "concept" every page says at the top that a lawyer
 * still has to check it. Company details stay `[in te vullen]` until the owner
 * fills in `COMPANY`. Switching to "final" makes `legal.test.ts` fail as long
 * as any `[in te vullen]` is left. Facts about the law come from
 * `docs/legal-notes.md` only.
 */

/** Shown wherever the owner still has to fill in something. */
export const TO_FILL = "[in te vullen]";

export type LegalStatus = "concept" | "final";

/**
 * "concept" until the lawyer has checked the texts and every `[in te vullen]`
 * is filled in. Only then set it to "final": the concept banner disappears.
 */
export const LEGAL_STATUS: LegalStatus = "concept";

/**
 * Version of the verwerkersovereenkomst, shown at the top of the page. Bump it
 * whenever the text of the agreement changes, so a signed copy always points to
 * one exact text.
 */
export const DPA_VERSION = "2026-12-v2";

export interface CompanyDetails {
  readonly name: string;
  /** Ondernemingsnummer, e.g. "BE 0123.456.789". */
  readonly kbo: string;
  /** Legal form and court of the register, e.g. "BV, RPR Antwerpen"; else "eenmanszaak". */
  readonly legalForm: string;
  readonly address: string;
  /** Where privacy questions go. */
  readonly email: string;
}

/** The provider's identity. The owner fills this in; nothing else needs to change. */
export const COMPANY: CompanyDetails = {
  name: TO_FILL,
  kbo: TO_FILL,
  legalForm: TO_FILL,
  address: TO_FILL,
  email: TO_FILL,
};

export function isFilled(value: string): boolean {
  return value.trim() !== "" && !value.includes(TO_FILL);
}

/** The company details, or null while any of them is still open (the footer then shows none). */
export function filledCompany(
  company: CompanyDetails = COMPANY,
): CompanyDetails | null {
  return Object.values(company).every(isFilled) ? company : null;
}

export type LegalBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; items: readonly string[] }
  | { kind: "table"; head: readonly string[]; rows: readonly (readonly string[])[] }
  /**
   * Empty lines to fill in on paper or in a PDF (the customer's details and the
   * signatures). A template for each signed copy, so never `[in te vullen]`.
   */
  | { kind: "form"; title: string; fields: readonly string[] };

export interface LegalSection {
  /** Anchor for the table of contents. */
  id: string;
  heading: string;
  blocks: readonly LegalBlock[];
}

export interface LegalDocument {
  title: string;
  /** ISO date, for the `<time>` element. */
  updatedIso: string;
  updatedLabel: string;
  /** Shown at the top, for documents that get signed. */
  version?: string;
  intro: string;
  sections: readonly LegalSection[];
}

const UPDATED = {
  updatedIso: "2026-12-29",
  updatedLabel: "29 december 2026",
} as const;

const company = {
  name: `Bedrijfsnaam: ${COMPANY.name}`,
  kbo: `Ondernemingsnummer (KBO): ${COMPANY.kbo}`,
  legalForm: `Rechtsvorm: ${COMPANY.legalForm}`,
  address: `Adres: ${COMPANY.address}`,
  email: `E-mailadres voor privacyvragen: ${COMPANY.email}`,
} as const;

/** One sentence per place, so privacy and bijlage 1 cannot drift apart. */
const RETENTION_RECORDS =
  "Zolang iemand in dienst is. Na het vertrek minstens 5 jaar na de laatste registratie (of de langere termijn van de werkgever). Daarna halen we de naam en de andere persoonsgegevens weg: de uren blijven zonder naam bewaard.";

/** Supabase's own statement (data residency and transfers FAQ, 6 October 2026). */
const TRANSFERS =
  "De database en de logins staan in Frankfurt. Supabase is een bedrijf uit Singapore, met een Amerikaans zusterbedrijf dat technische hulp geeft. Hun medewerkers kunnen van buiten de EU bij gegevens als dat nodig is om een probleem op te lossen. Supabase houdt die toegang bij. Voor die doorgifte gelden de modelcontractbepalingen van de Europese Commissie.";

/** End of the service (owner decisions 2026-12-10/11): 30 days to look and export, then the names go, a year after the end everything goes. */
const GRACE_DAYS = 30;

/** What happens after the 30 days; one text for the terms and the processor agreement so they cannot drift apart. */
const AFTER_GRACE =
  "Daarna verwijdert Cloxa de namen en contactgegevens van de medewerkers en van de organisatie; de registraties blijven alleen met een nummer bewaard. Een jaar na het einde van de dienst verwijdert Cloxa alles. Back-ups bij de databaseleverancier verdwijnen volgens hun eigen bewaartermijn. Wil de klant dat alles eerder verwijderd wordt, dan doet Cloxa dat op uitdrukkelijk verzoek.";

export const privacyDocument: LegalDocument = {
  title: "Privacyverklaring",
  ...UPDATED,
  intro:
    "Cloxa helpt werkgevers de werktijd van hun medewerkers te registreren. In deze tekst lees je welke persoonsgegevens we verwerken, waarom, hoelang we ze bewaren en welke rechten je hebt.",
  sections: [
    {
      id: "wie",
      heading: "Wie zijn wij?",
      blocks: [
        {
          kind: "list",
          items: [
            company.name,
            company.kbo,
            company.legalForm,
            company.address,
            company.email,
          ],
        },
        {
          kind: "p",
          text: "In deze tekst betekent “Cloxa”, “wij” en “ons” het bedrijf hierboven.",
        },
      ],
    },
    {
      id: "rollen",
      heading: "Onze rol: verwerker of verantwoordelijke",
      blocks: [
        {
          kind: "p",
          text: "Onze rol hangt af van over wiens gegevens het gaat.",
        },
        {
          kind: "table",
          head: ["Gegevens van", "Onze rol", "Wie beslist over de gegevens?"],
          rows: [
            [
              "Medewerkers van een werkgever die Cloxa gebruikt",
              "Verwerker",
              "De werkgever is verantwoordelijke. Wij verwerken de gegevens alleen op zijn instructies, volgens de verwerkersovereenkomst.",
            ],
            ["Bezoekers van deze website", "Verantwoordelijke", "Wij."],
            [
              "Bedrijven en contactpersonen die een pilot aanvragen",
              "Verantwoordelijke",
              "Wij.",
            ],
          ],
        },
        {
          kind: "p",
          text: "Ben je medewerker en heb je een vraag over je uren of je rechten? Stel die dan eerst aan je werkgever. Wij helpen je werkgever om je vraag te beantwoorden.",
        },
      ],
    },
    {
      id: "gegevens",
      heading: "Welke gegevens verwerken we?",
      blocks: [
        {
          kind: "p",
          text: "Als je onze website bezoekt:",
        },
        {
          kind: "list",
          items: [
            "Technische gegevens die je browser meestuurt, zoals het IP-adres en de gevraagde pagina. We gebruiken die om de website te tonen en te beveiligen.",
            "We gebruiken geen advertentie- of trackingcookies.",
          ],
        },
        {
          kind: "p",
          text: "Als je een pilot aanvraagt:",
        },
        {
          kind: "list",
          items: [
            "Naam van het bedrijf, ondernemingsnummer, aantal medewerkers en sector.",
            "Je naam, je e-mailadres en, als je dat invult, je telefoonnummer.",
            "Je bericht, als je er een schrijft.",
            "Het moment waarop je toestemming gaf om contact met je op te nemen.",
            "Om misbruik te beperken bewaren we een afgeleide code van je IP-adres en e-mailadres (een hash, dus niet leesbaar), ongeveer 24 uur.",
            "Wij krijgen een korte melding per e-mail als er een nieuwe aanvraag is. Daarin staan alleen de naam van het bedrijf, de sector en het aantal medewerkers. Je naam en je contactgegevens staan er niet in.",
          ],
        },
        {
          kind: "p",
          text: "Als je inlogt in Cloxa (als medewerker, leidinggevende of beheerder):",
        },
        {
          kind: "list",
          items: [
            "Om misbruik te beperken bewaren we een afgeleide code van je IP-adres en e-mailadres (een hash, dus niet leesbaar), ongeveer 24 uur.",
            "Typt iemand een verkeerde kioskcode? Dan staat in het logboek van de organisatie bij welke naam, op welke tablet en wanneer. De code zelf bewaren we niet. Dat logboek bewaren we even lang als de tijdsregistraties.",
            "Onze inlogdienst houdt technische gegevens over het inloggen bij, zoals het tijdstip, het IP-adres en de browser. Die dienen alleen om het inloggen te beveiligen en om storingen op te lossen.",
            "Cookies die nodig zijn om je aangemeld te houden. Je leest er meer over bij “Cookies en gegevens op je toestel”.",
          ],
        },
        {
          kind: "p",
          text: "Als een werkgever Cloxa gebruikt voor zijn medewerkers (wij zijn dan verwerker):",
        },
        {
          kind: "list",
          items: [
            "Naam, personeelsnummer (als de werkgever dat invult), statuut (bijvoorbeeld bediende, arbeider of student), taal, rol en de locaties waaraan een medewerker is gekoppeld.",
            "Het e-mailadres van wie inlogt. Een medewerker kan ook in Cloxa staan zonder account en zonder e-mailadres.",
            "Uitnodigingen per e-mail: naar welk adres, voor welke rol en of de uitnodiging is aanvaard.",
            "Geplande uren en de echte registraties: starten, stoppen en pauzes. Daarbij bewaren we de tijd van onze server en, apart, de tijd die het toestel van de medewerker gaf.",
            "Bij een registratie op een kiosk-tablet: welke tablet het was.",
            "De kiosk-tablets van de werkgever: de naam van de tablet, de locatie en wanneer hij het laatst gebruikt werd.",
            "Correcties met de reden die de medewerker of leidinggevende opgaf.",
            "Een logboek van wat er in de organisatie gebeurde, zoals wie een correctie goedkeurde.",
            "Een persoonlijke code voor de kiosk. Die bewaren we niet leesbaar, alleen in een afgeleide vorm.",
            "Exportbestanden van de uren die de werkgever maakt.",
            "Gegevens van optionele onderdelen die de werkgever aanzet, bijvoorbeeld voor studenten of interim-medewerkers.",
            "Als de werkgever dat aanzet: bij het starten geeft de medewerker aan of hij op de locatie of thuis werkt.",
          ],
        },
      ],
    },
    {
      id: "cookies",
      heading: "Cookies en gegevens op je toestel",
      blocks: [
        {
          kind: "p",
          text: "We gebruiken alleen cookies die strikt nodig zijn om Cloxa te laten werken, bijvoorbeeld om je aangemeld te houden. Je kunt ze wissen in je browser, maar dan word je afgemeld.",
        },
        {
          kind: "table",
          head: ["Cookie", "Waarvoor", "Hoelang"],
          rows: [
            [
              "sb-… (Supabase)",
              "Je aangemeld houden.",
              "Tot je afmeldt, en maximaal 400 dagen.",
            ],
            [
              "cx_flow",
              "Je e-mailadres onthouden tussen “code vragen” en “code invullen”.",
              "10 minuten.",
            ],
            [
              "cx_org",
              "De organisatie die je koos, als je voor meer dan één organisatie werkt.",
              "30 dagen.",
            ],
            [
              "cx_act",
              "Leidinggevenden en beheerders afmelden na 30 minuten zonder activiteit.",
              "30 minuten.",
            ],
            [
              "cx_site",
              "De locatie die je koos, als je op meer dan één locatie werkt.",
              "30 dagen.",
            ],
            [
              "cx_kiosk",
              "Een gekoppelde kiosk-tablet herkennen. Alleen op die tablet.",
              "1 jaar.",
            ],
          ],
        },
        {
          kind: "p",
          text: "In je browser bewaren we ook:",
        },
        {
          kind: "list",
          items: [
            "Een start, stop of pauze als je even geen verbinding hebt. Zodra er weer verbinding is, sturen we die door en verdwijnt ze van je toestel.",
            "Een kopie van je klokscherm, zodat je ook zonder verbinding kunt klokken. Ze verdwijnt als je uitlogt.",
            "Welke antwoorden en wijzigingen je al zag, zodat we ze niet opnieuw als nieuw tonen.",
            "Als de werkgever dat aanzet: je laatste keuze tussen “op locatie” en “thuis”, zodat je die niet elke keer opnieuw moet kiezen.",
          ],
        },
      ],
    },
    {
      id: "biometrie",
      heading: "Geen biometrie en geen volgen van locatie",
      blocks: [
        {
          kind: "list",
          items: [
            "We gebruiken nooit vingerafdrukken, gezichtsherkenning of andere biometrische gegevens.",
            "We houden geen GPS-locatie bij en volgen niemand. De enige “locatie” is de keuze tussen “op locatie” of “thuis” bij het starten, en alleen als de werkgever dat aanzet.",
          ],
        },
      ],
    },
    {
      id: "doelen",
      heading: "Waarom mogen we dit verwerken?",
      blocks: [
        {
          kind: "table",
          head: ["Doel", "Rechtsgrond"],
          rows: [
            [
              "Je pilotaanvraag bekijken en contact met je opnemen",
              "Je toestemming (art. 6.1.a AVG). Je kunt die altijd intrekken.",
            ],
            [
              "De website tonen en beveiligen, en misbruik tegengaan (bijvoorbeeld te veel aanvragen of pogingen om in te loggen)",
              "Ons gerechtvaardigd belang om de dienst veilig te houden (art. 6.1.f AVG).",
            ],
            [
              "Werktijd registreren voor een werkgever",
              "Wij handelen op instructie van de werkgever. De werkgever kiest zelf zijn rechtsgrond, bijvoorbeeld een wettelijke verplichting waar registratie verplicht is, of de uitvoering van de arbeidsovereenkomst.",
            ],
          ],
        },
        {
          kind: "p",
          text: "We nemen geen beslissingen over mensen die alleen door een computer worden genomen. Cloxa toont uren en tellers als feitelijke registratie. Het berekent geen loon.",
        },
      ],
    },
    {
      id: "bewaartermijn",
      heading: "Hoelang bewaren we gegevens?",
      blocks: [
        {
          kind: "table",
          head: ["Gegevens", "Bewaartermijn"],
          rows: [
            [
              "Pilotaanvragen",
              "12 maanden na de aanvraag. Daarna worden ze automatisch verwijderd. Vraag je het eerder, dan verwijderen we je aanvraag eerder.",
            ],
            ["Afgeleide codes tegen misbruik", "Ongeveer 24 uur."],
            [
              "Technische gegevens over het inloggen en de server",
              "Kort, alleen zo lang als nodig is voor de beveiliging en om storingen op te lossen.",
            ],
            [
              "Gegevens van medewerkers, tijdsregistraties en de bijbehorende logboeken",
              RETENTION_RECORDS,
            ],
            [
              "Exportbestanden",
              "Minstens 5 jaar na het einde van de periode waarover ze gaan (of de langere termijn van de werkgever). Daarna verwijderen we ze. Stopt de werkgever met Cloxa, dan verwijderen we ze al 30 dagen na het einde van de dienst.",
            ],
            [
              "Als een werkgever stopt met Cloxa",
              `De werkgever kan de gegevens nog ${GRACE_DAYS} dagen bekijken en exporteren. Daarna verwijderen we de namen en contactgegevens: de registraties blijven alleen met een nummer bewaard. Een jaar na het einde van de dienst verwijderen we alles. Back-ups bij onze databaseleverancier verdwijnen volgens hun eigen bewaartermijn.`,
            ],
          ],
        },
      ],
    },
    {
      id: "ontvangers",
      heading: "Wie helpt ons bij de verwerking?",
      blocks: [
        {
          kind: "p",
          text: "We werken met deze partijen (onderverwerkers). We verkopen geen gegevens en gebruiken ze niet voor reclame.",
        },
        {
          kind: "table",
          head: ["Partij", "Waarvoor", "Waar"],
          rows: [
            [
              "Supabase",
              "De database en het inloggen",
              "Frankfurt (EU). Hulp kan van buiten de EU komen.",
            ],
            [
              "Hostinger (server)",
              "De server waarop de website en de app draaien",
              "Datacenter in de EU",
            ],
            [
              "Hostinger (e-mail)",
              "E-mails verzenden, zoals inlogcodes, uitnodigingen en een melding aan ons bij een nieuwe pilotaanvraag",
              `EU ${TO_FILL}`,
            ],
            [
              "Cloudflare Turnstile",
              "Nagaan of het formulier om een pilot aan te vragen door een persoon wordt ingevuld. Alleen op dat formulier, niet bij het inloggen. Cloudflare kan dan je IP-adres en browsergegevens verwerken.",
              `${TO_FILL} (locatie controleren)`,
            ],
          ],
        },
        {
          kind: "p",
          text: `${TRANSFERS} Komt er een andere partij bij die gegevens buiten de EU verwerkt, dan vermelden we dat hier.`,
        },
      ],
    },
    {
      id: "beveiliging",
      heading: "Hoe beveiligen we gegevens?",
      blocks: [
        {
          kind: "list",
          items: [
            "Al het verkeer loopt via een beveiligde verbinding (HTTPS).",
            "Elke organisatie ziet alleen haar eigen gegevens.",
            "Leidinggevenden en beheerders moeten inloggen met een tweede stap (een code uit een beveiligingsapp).",
            "Correcties komen bij de registraties, ze vervangen niets. Zo blijft zichtbaar wat er gebeurde.",
          ],
        },
        {
          kind: "p",
          text: "Geen enkel systeem is helemaal veilig. Merk je iets vreemds op, laat het ons dan meteen weten.",
        },
      ],
    },
    {
      id: "rechten",
      heading: "Jouw rechten",
      blocks: [
        {
          kind: "p",
          text: "Je hebt het recht om:",
        },
        {
          kind: "list",
          items: [
            "te weten welke gegevens we van je hebben en een kopie te krijgen;",
            "fouten te laten verbeteren;",
            "gegevens te laten verwijderen of de verwerking te laten beperken, als de wet dat toelaat;",
            "bezwaar te maken tegen verwerking op basis van ons gerechtvaardigd belang;",
            "je gegevens mee te nemen in een gangbaar bestand, waar dat van toepassing is;",
            "je toestemming in te trekken. Dat heeft geen gevolgen voor wat we eerder deden.",
          ],
        },
        {
          kind: "p",
          text: "Gaat het over je uren als medewerker? Vraag het dan aan je werkgever. Gaat het over je website-bezoek of pilotaanvraag? Mail ons via het adres onderaan. We antwoorden binnen een maand.",
        },
        {
          kind: "p",
          text: "Ben je niet tevreden over ons antwoord? Je kunt een klacht indienen bij de Gegevensbeschermingsautoriteit (GBA), via gegevensbeschermingsautoriteit.be.",
        },
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      blocks: [
        {
          kind: "list",
          items: [
            company.name,
            company.kbo,
            company.legalForm,
            company.address,
            company.email,
          ],
        },
      ],
    },
    {
      id: "wijzigingen",
      heading: "Wijzigingen",
      blocks: [
        {
          kind: "p",
          text: "We kunnen deze tekst aanpassen, bijvoorbeeld als we een nieuwe partij inschakelen. Bovenaan zie je wanneer hij het laatst is bijgewerkt.",
        },
      ],
    },
  ],
};

export const termsDocument: LegalDocument = {
  title: "Voorwaarden voor de pilot",
  ...UPDATED,
  intro:
    "Deze voorwaarden gelden voor bedrijven die Cloxa uitproberen in een pilot. Ze zijn bewust kort en eenvoudig.",
  sections: [
    {
      id: "wie",
      heading: "Wie zijn wij?",
      blocks: [
        {
          kind: "list",
          items: [
            company.name,
            company.kbo,
            company.legalForm,
            company.address,
            company.email,
          ],
        },
        {
          kind: "p",
          text: "“Cloxa” is het bedrijf hierboven. “De klant” is het bedrijf dat de pilot aanvraagt.",
        },
      ],
    },
    {
      id: "pilot",
      heading: "Wat is de pilot?",
      blocks: [
        {
          kind: "list",
          items: [
            "Een pilot is een proefperiode waarin de klant Cloxa uitprobeert.",
            "De pilot is gratis. Willen we daarna een prijs vragen, dan spreken we die vooraf en schriftelijk af met de klant.",
            "De pilot duurt 3 maanden, tenzij we iets anders afspreken.",
            "Cloxa activeert een pilot handmatig, op aanvraag. Cloxa mag een aanvraag weigeren.",
          ],
        },
      ],
    },
    {
      id: "gebruik",
      heading: "Hoe gebruik je Cloxa?",
      blocks: [
        {
          kind: "list",
          items: [
            "De klant geeft juiste gegevens door en zorgt dat elke gebruiker zijn eigen account gebruikt.",
            "De klant gebruikt Cloxa niet voor iets wat de wet of deze voorwaarden niet toelaten, en probeert de beveiliging niet te omzeilen.",
            "De klant zorgt dat zijn medewerkers weten dat hun werktijd wordt geregistreerd.",
          ],
        },
      ],
    },
    {
      id: "geen-garantie",
      heading: "Geen garantie op beschikbaarheid",
      blocks: [
        {
          kind: "list",
          items: [
            "Voor de pilot geldt geen serviceniveau (geen SLA). We doen ons best, maar Cloxa kan soms niet beschikbaar zijn, bijvoorbeeld bij onderhoud of storingen.",
            "We bieden ondersteuning op redelijke wijze, zonder vaste reactietijd.",
            "Elke partij kan de pilot stoppen met een opzegtermijn van 14 dagen.",
          ],
        },
      ],
    },
    {
      id: "verantwoordelijkheid",
      heading: "De klant blijft verantwoordelijk voor de wet",
      blocks: [
        {
          kind: "list",
          items: [
            "Cloxa registreert feitelijk werktijd. Het geeft geen juridisch advies en berekent geen loon of andere gevolgen van uren.",
            "De klant blijft zelf verantwoordelijk voor zijn wettelijke verplichtingen als werkgever, zoals het bijhouden van de juiste registraties, het arbeidsreglement, de loonadministratie en de bescherming van persoonsgegevens.",
            "Cloxa vervangt Dimona niet, en ook Checkin@Work, CIAO en de GKS niet. De klant blijft die meldingen zelf doen.",
            "Voor een algemene verplichting om arbeidstijd te registreren is er alleen een ontwerp. Dat is nog geen wet. Cloxa garandeert dan ook niet dat het gebruik ervan aan alle wettelijke eisen voldoet, nu of later.",
            "Tellers en totalen in Cloxa zijn indicatief.",
          ],
        },
      ],
    },
    {
      id: "gegevens",
      heading: "Persoonsgegevens",
      blocks: [
        {
          kind: "list",
          items: [
            "De klant is verantwoordelijk voor de gegevens van zijn medewerkers. Cloxa verwerkt ze als verwerker, volgens de verwerkersovereenkomst.",
            "Voor de gegevens van bezoekers en van pilotaanvragen geldt de privacyverklaring.",
          ],
        },
      ],
    },
    {
      id: "einde",
      heading: "Als de pilot stopt",
      blocks: [
        {
          kind: "list",
          items: [
            `Na het einde van de pilot kan niemand van de klant nog uren registreren. De eigenaar en de beheerders van de klant kunnen de gegevens nog ${GRACE_DAYS} dagen bekijken en exporteren.`,
            "Sommige registraties moet een werkgever een aantal jaren bewaren. Wil de klant die gegevens houden, dan exporteert en bewaart hij ze zelf.",
            AFTER_GRACE,
          ],
        },
      ],
    },
    {
      id: "aansprakelijkheid",
      heading: "Aansprakelijkheid",
      blocks: [
        {
          kind: "p",
          text: `Cloxa is alleen aansprakelijk voor schade zoals hier beschreven. ${TO_FILL} (een jurist bepaalt de precieze beperking).`,
        },
      ],
    },
    {
      id: "recht",
      heading: "Toepasselijk recht",
      blocks: [
        {
          kind: "p",
          text: "Op deze voorwaarden is Belgisch recht van toepassing. Bij een geschil zijn de rechtbanken van de plaats waar Cloxa gevestigd is bevoegd.",
        },
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      blocks: [
        {
          kind: "list",
          items: [
            company.name,
            company.kbo,
            company.legalForm,
            company.address,
            company.email,
          ],
        },
      ],
    },
  ],
};

export const dpaDocument: LegalDocument = {
  title: "Verwerkersovereenkomst",
  ...UPDATED,
  version: DPA_VERSION,
  intro:
    "Dit is een model van een verwerkersovereenkomst volgens artikel 28 van de AVG (GDPR). Ze geldt tussen de klant (de verwerkingsverantwoordelijke) en Cloxa (de verwerker), voor de gegevens van medewerkers die de klant in Cloxa registreert.",
  sections: [
    {
      id: "partijen",
      heading: "Partijen",
      blocks: [
        {
          kind: "p",
          text: `Cloxa (verwerker): ${COMPANY.name}, ondernemingsnummer ${COMPANY.kbo}, ${COMPANY.address}.`,
        },
        {
          kind: "form",
          title: "De klant (verwerkingsverantwoordelijke)",
          fields: [
            "Naam van het bedrijf",
            "Ondernemingsnummer",
            "Adres",
            "Vertegenwoordigd door",
          ],
        },
      ],
    },
    {
      id: "voorwerp",
      heading: "1. Voorwerp en duur",
      blocks: [
        {
          kind: "p",
          text: "Cloxa verwerkt persoonsgegevens voor de klant om werktijd te registreren, zoals beschreven in bijlage 1. Deze overeenkomst geldt zolang Cloxa gegevens van de klant verwerkt, ook tijdens een pilot.",
        },
      ],
    },
    {
      id: "instructies",
      heading: "2. Instructies van de klant",
      blocks: [
        {
          kind: "list",
          items: [
            "Cloxa verwerkt persoonsgegevens alleen op gedocumenteerde instructies van de klant. De instellingen die de klant in Cloxa kiest en deze overeenkomst zijn die instructies.",
            "Vindt Cloxa dat een instructie strijdig is met de AVG of met andere Europese of Belgische regels over gegevensbescherming, dan meldt Cloxa dat onmiddellijk aan de klant.",
            "De klant beslist zelf over de rechtsgrond en het doel van de verwerking, en informeert zijn medewerkers.",
          ],
        },
      ],
    },
    {
      id: "vertrouwelijkheid",
      heading: "3. Vertrouwelijkheid",
      blocks: [
        {
          kind: "p",
          text: "Wie bij Cloxa toegang heeft tot de gegevens, is gebonden aan vertrouwelijkheid en krijgt alleen toegang als dat nodig is.",
        },
      ],
    },
    {
      id: "beveiliging",
      heading: "4. Beveiliging",
      blocks: [
        {
          kind: "p",
          text: "Cloxa neemt passende technische en organisatorische maatregelen om de gegevens te beveiligen. Bijlage 2 geeft een overzicht.",
        },
      ],
    },
    {
      id: "onderverwerkers",
      heading: "5. Onderverwerkers",
      blocks: [
        {
          kind: "list",
          items: [
            "De klant geeft Cloxa algemene toestemming om de onderverwerkers uit bijlage 3 in te schakelen.",
            "Wil Cloxa een onderverwerker toevoegen of vervangen, dan verwittigt Cloxa de klant minstens 30 dagen vooraf. De klant kan dan bezwaar maken.",
            "Cloxa sluit met elke onderverwerker een overeenkomst met dezelfde verplichtingen als in deze overeenkomst, en blijft verantwoordelijk tegenover de klant.",
          ],
        },
      ],
    },
    {
      id: "rechten",
      heading: "6. Rechten van betrokkenen",
      blocks: [
        {
          kind: "p",
          text: "Cloxa helpt de klant, met passende middelen, om verzoeken van medewerkers te beantwoorden, zoals een vraag om inzage. Krijgt Cloxa zelf zo'n verzoek van een medewerker van de klant, dan stuurt Cloxa het door en beantwoordt het niet zelf.",
        },
      ],
    },
    {
      id: "bijstand",
      heading: "7. Bijstand bij andere verplichtingen",
      blocks: [
        {
          kind: "p",
          text: "Cloxa helpt de klant, rekening houdend met de aard van de verwerking, bij de beveiliging, bij het melden van datalekken en bij een gegevensbeschermingseffectbeoordeling (DPIA) als die nodig is.",
        },
      ],
    },
    {
      id: "datalekken",
      heading: "8. Datalekken",
      blocks: [
        {
          kind: "p",
          text: "Ontdekt Cloxa een inbreuk op de beveiliging van persoonsgegevens van de klant, dan verwittigt Cloxa de klant zonder onredelijke vertraging, en uiterlijk binnen 48 uur na de ontdekking. Cloxa geeft de informatie die de klant nodig heeft om het lek te melden.",
        },
      ],
    },
    {
      id: "doorgifte",
      heading: "9. Doorgifte buiten de EU",
      blocks: [
        {
          kind: "p",
          text: `${TRANSFERS} De klant gaat akkoord met deze doorgifte. Andere doorgiften buiten de EU doet Cloxa alleen met een geldig doorgiftemechanisme en nadat de klant verwittigd is.`,
        },
      ],
    },
    {
      id: "audit",
      heading: "10. Controle",
      blocks: [
        {
          kind: "p",
          text: "Cloxa geeft de klant de informatie die nodig is om aan te tonen dat Cloxa deze overeenkomst naleeft, en laat audits toe. Een audit wordt minstens 30 dagen op voorhand aangekondigd en verstoort de dienst zo weinig mogelijk.",
        },
      ],
    },
    {
      id: "einde",
      heading: "11. Einde van de verwerking",
      blocks: [
        {
          kind: "list",
          items: [
            `Na het einde van de dienst kunnen de eigenaar en de beheerders van de klant de gegevens nog ${GRACE_DAYS} dagen bekijken en exporteren in een gangbaar bestand. Er kan dan niet meer geregistreerd worden.`,
            AFTER_GRACE,
            "Voor registraties die de klant als werkgever een aantal jaren moet bewaren, is de klant zelf verantwoordelijk om ze op te halen (te exporteren) en te bewaren.",
            "Cloxa mag gegevens langer bewaren als de wet dat vraagt.",
          ],
        },
      ],
    },
    {
      id: "recht",
      heading: "12. Aansprakelijkheid en recht",
      blocks: [
        {
          kind: "p",
          text: `Op deze overeenkomst is Belgisch recht van toepassing. Bij een geschil zijn de rechtbanken van de plaats waar Cloxa gevestigd is bevoegd. Voor aansprakelijkheid gelden de voorwaarden van de dienst. Beperking van de aansprakelijkheid: ${TO_FILL} (een jurist bepaalt die).`,
        },
      ],
    },
    {
      id: "bijlage-1",
      heading: "Bijlage 1: gegevens en betrokkenen",
      blocks: [
        {
          kind: "table",
          head: ["Onderdeel", "Beschrijving"],
          rows: [
            [
              "Doel",
              "Werktijd van medewerkers feitelijk registreren, plannen en exporteren.",
            ],
            [
              "Betrokkenen",
              "Medewerkers, leidinggevenden en beheerders van de klant, inclusief studenten, flexi-jobbers en interim-medewerkers als de klant die onderdelen gebruikt.",
            ],
            [
              "Soorten gegevens",
              "Naam, personeelsnummer, statuut, taal, e-mailadres (alleen wie inlogt), rol, koppeling aan locaties, uitnodigingen per e-mail, geplande uren, registraties (starten, stoppen, pauzes) met servertijd en toesteltijd, welke kiosk-tablet gebruikt werd, de kiosk-tablets zelf (naam, locatie, laatst gebruikt), correcties met reden, logboek, kiosk-code (afgeleide vorm), exportbestanden, gegevens van optionele onderdelen en, als de klant dat aanzet, de keuze tussen op locatie of thuis. Tegen misbruik bij het inloggen: een afgeleide code (hash) van IP-adres en e-mailadres, ongeveer 24 uur. Geen biometrische gegevens en geen GPS-locatie.",
            ],
            [
              "Aard van de verwerking",
              "Bewaren in een database (hosting), tonen in de app en op de kiosk-tablet, registreren, corrigeren, exporteren naar een bestand, e-mails versturen (inlogcodes en uitnodigingen) en na de bewaartermijn de namen weghalen en na het einde van de dienst alles verwijderen. Een start, stop of pauze kan tijdelijk op het toestel van de medewerker wachten als er geen verbinding is. Cloxa berekent geen loon.",
            ],
            ["Bewaartermijn", RETENTION_RECORDS],
          ],
        },
      ],
    },
    {
      id: "bijlage-2",
      heading: "Bijlage 2: beveiligingsmaatregelen",
      blocks: [
        {
          kind: "list",
          items: [
            "Beveiligde verbinding (HTTPS) voor al het verkeer.",
            "Gescheiden gegevens per organisatie, met toegangsregels in de database zelf.",
            "Inloggen met een e-mailcode of link, zonder wachtwoord. Leidinggevenden en beheerders hebben een tweede stap nodig.",
            "Beperking van pogingen om in te loggen.",
            "Registraties en logboek kunnen alleen aangevuld worden. Een correctie komt erbij en vervangt niets.",
            "Toegang van personeel van Cloxa tot klantgegevens alleen waar nodig.",
            "Beveiligde hosting in de EU met beperkte toegang tot de server.",
          ],
        },
      ],
    },
    {
      id: "bijlage-3",
      heading: "Bijlage 3: onderverwerkers",
      blocks: [
        {
          kind: "table",
          head: ["Onderverwerker", "Waarvoor", "Waar"],
          rows: [
            [
              "Supabase",
              "Database en inloggen",
              "Frankfurt (EU). Hulp kan van buiten de EU komen.",
            ],
            [
              "Hostinger (server)",
              "Server voor de website en de app",
              "Datacenter in de EU",
            ],
            [
              "Hostinger (e-mail)",
              "E-mails zoals inlogcodes en uitnodigingen",
              `EU ${TO_FILL}`,
            ],
          ],
        },
      ],
    },
    {
      id: "ondertekening",
      heading: "Ondertekening",
      blocks: [
        {
          kind: "p",
          text: `Druk deze overeenkomst af of bewaar ze als pdf, en vul hieronder in. Vermeld altijd de versie (${DPA_VERSION}).`,
        },
        {
          kind: "form",
          title: "Voor de klant",
          fields: ["Naam", "Functie", "Datum en plaats", "Handtekening"],
        },
        {
          kind: "form",
          title: "Voor Cloxa",
          fields: ["Naam", "Functie", "Datum en plaats", "Handtekening"],
        },
      ],
    },
  ],
};

export interface EmployeeNoticeOptions {
  /** The organization's name, as the employer. */
  employer: string;
  /** The telework module is on: staff pick "op locatie" or "thuis" when they start. */
  telework: boolean;
  /** The student module is on: hours at other employers can be filled in. */
  student?: boolean;
  /** The interim module is on: the agency and its reference can be filled in. */
  interim?: boolean;
}

/**
 * A concept text for an employer to give to staff or adapt for the work
 * regulations. The employer is the controller. Retention and the end-of-service
 * period come from the same constants as the privacy statement. Paragraphs for
 * optional features only appear when the employer has them on. There is no GPS
 * or other location feature, so none is described beyond "we don't track".
 */
export function employeeNoticeDocument(options: EmployeeNoticeOptions): LegalDocument {
  const recorded = [
    "Je naam, je statuut (bijvoorbeeld bediende of arbeider), je taal en je rol in Cloxa. Ook je personeelsnummer en je e-mailadres, als je werkgever die invult.",
    "Op welke locaties je werkt.",
    "Je geplande uren.",
    "Je echte registraties: starten, stoppen en pauzes. We bewaren de tijd van de server van Cloxa. Daarnaast bewaren we apart de tijd die je toestel gaf.",
    "Bij een registratie op een kiosk-tablet: welke tablet het was.",
    "Correcties, met de reden die jij of je leidinggevende opgaf. Een correctie komt erbij. De oorspronkelijke registratie blijft zichtbaar.",
    "Een logboek van wat er in de organisatie gebeurde, zoals wie een correctie goedkeurde.",
    "Een persoonlijke kioskcode, alleen in een afgeleide vorm die niemand kan teruglezen. Verkeerde pogingen staan in het logboek, zonder de code zelf.",
  ];
  if (options.telework) {
    recorded.push(
      "Bij het starten kies je of je op de locatie of thuis werkt. Die keuze bewaren we bij je registratie.",
    );
  }
  if (options.student) {
    recorded.push(
      "Werk je als student? Dan kan je werkgever ook het aantal uren noteren dat je dit jaar al bij andere werkgevers werkte.",
    );
  }
  if (options.interim) {
    recorded.push(
      "Werk je via een uitzendkantoor? Dan kan je werkgever ook de naam van het kantoor en een referentie noteren.",
    );
  }
  return {
    title: "Informatie voor medewerkers over de tijdsregistratie",
    ...UPDATED,
    intro: `${options.employer} registreert je werktijd met Cloxa. In deze tekst lees je wat er bewaard wordt, hoelang, en hoe je het zelf kunt bekijken en laten verbeteren.`,
    sections: [
      {
        id: "verantwoordelijke",
        heading: "Wie is verantwoordelijk?",
        blocks: [
          {
            kind: "p",
            text: `${options.employer} is je werkgever en beslist waarom en hoe je werktijd wordt geregistreerd. Cloxa is de verwerker en handelt op instructie van je werkgever. Meer over de rol van Cloxa lees je in de privacyverklaring van Cloxa.`,
          },
          {
            kind: "p",
            text: `Waarom registreren we je werktijd? ${TO_FILL} (de werkgever vult dit in, bijvoorbeeld om je gewerkte uren correct bij te houden).`,
          },
          {
            kind: "p",
            text: `Op welke rechtsgrond? ${TO_FILL} (de werkgever vult dit in, bijvoorbeeld een wettelijke verplichting of je arbeidsovereenkomst).`,
          },
          {
            kind: "p",
            text: `Contact voor vragen over je gegevens: ${TO_FILL} (naam of dienst, e-mailadres en, als die er is, de functionaris voor gegevensbescherming).`,
          },
        ],
      },
      {
        id: "wat",
        heading: "Wat wordt er bewaard?",
        blocks: [{ kind: "list", items: recorded }],
      },
      {
        id: "wie-ziet",
        heading: "Wie ziet je gegevens?",
        blocks: [
          {
            kind: "list",
            items: [
              "Jij ziet je eigen gegevens.",
              "Je leidinggevende ziet de gegevens van de mensen op de locaties die hij of zij leidt. De eigenaar en de beheerders zien die van iedereen in de organisatie.",
              "Hangt er een tablet (kiosk) om te klokken? Iedereen die ervoor staat, ziet de namen van de mensen op die locatie. Je werkgever kiest per tablet of er ook staat wie er werkt of pauze heeft, en hoelang al. Dat kunnen ook collega's en klanten zien.",
              "Je eigen uren komen op die tablet pas na je pincode in beeld, als je werkgever dat aanzet.",
              "Je werkgever kan de uren in een bestand opslaan en doorgeven, bijvoorbeeld aan het sociaal secretariaat.",
              "Cloxa en de bedrijven die voor Cloxa werken, verwerken de gegevens voor je werkgever. Welke dat zijn, staat in de privacyverklaring van Cloxa.",
              TRANSFERS,
            ],
          },
        ],
      },
      {
        id: "wat-niet",
        heading: "Wat gebeurt er niet?",
        blocks: [
          {
            kind: "list",
            items: [
              "Er worden geen biometrische gegevens gebruikt, zoals vingerafdrukken of gezichtsherkenning.",
              "Cloxa houdt je locatie niet bij en volgt je niet.",
              "Cloxa berekent geen loon. Het toont je uren en tellers als feitelijke registratie, met de vermelding “indicatief”.",
              "Er worden geen beslissingen over jou genomen die alleen door een computer worden genomen.",
            ],
          },
        ],
      },
      {
        id: "bewaren",
        heading: "Hoelang worden gegevens bewaard?",
        blocks: [
          { kind: "p", text: RETENTION_RECORDS },
          {
            kind: "p",
            text: `Ga je uit dienst en had je een login, dan kun je je gegevens nog downloaden tot Cloxa je naam weghaalt. Als een werkgever stopt met Cloxa, kan die werkgever de gegevens nog ${GRACE_DAYS} dagen bekijken en exporteren. Daarna verwijdert Cloxa de namen, en een jaar na het einde van de dienst alles.`,
          },
        ],
      },
      {
        id: "inzage",
        heading: "Zelf kijken en laten verbeteren",
        blocks: [
          {
            kind: "list",
            items: [
              "Heb je een login? Zolang je in dienst bent, zie je je eigen uren in de app onder Uren.",
              "Onder Ik, bij “Download al mijn gegevens”, haal je alles op wat je werkgever via Cloxa over jou bewaart.",
              "Klopt een registratie niet? Vraag een correctie in de app. Je leidinggevende beoordeelt ze.",
              "Verandert een leidinggevende iets aan je registraties, dan zie je dat in de app.",
              "Je hebt ook het recht om gegevens te laten verwijderen, de verwerking te laten beperken, bezwaar te maken of je gegevens mee te nemen, als de wet dat toelaat. Vraag dat aan je werkgever.",
            ],
          },
          {
            kind: "p",
            text: "Klok je alleen op de tablet en heb je geen login? Dan heb je dezelfde rechten. Vraag aan je leidinggevende om je uren te tonen of te verbeteren. Wil je al je gegevens? De eigenaar of een beheerder kan ze uit Cloxa halen en aan jou geven. Je werkgever vertelt het je ook als er iets aan je uren verandert.",
          },
          {
            kind: "p",
            text: "Ben je niet tevreden over het antwoord? Je kunt een klacht indienen bij de Gegevensbeschermingsautoriteit (GBA), via gegevensbeschermingsautoriteit.be.",
          },
        ],
      },
    ],
  };
}
