// The closed header alias table of column-role detection (M2-05, `.kiro/specs/column-mapping/`).
// Header names an ERP or a spreadsheet commonly uses for each target role, in English, German,
// French, Spanish, Dutch, Italian and Japanese. A header matches after `normaliseHeader`: NFKC,
// lower case, and only letters and digits kept ("Zip Code" → "zipcode", "Straße" → "straße").
// The table is closed: a header that is not listed is matched by value shape or not at all, never
// guessed from a part of its text.

export const TARGET_ROLES = [
  "name",
  "addressLine1",
  "addressLine2",
  "addressLine3",
  "addressLine4",
  "street",
  "buildingNumber",
  "postcode",
  "town",
  "region",
  "country",
  "iban",
  "account",
  "ignore",
] as const;
export type TargetRole = (typeof TARGET_ROLES)[number];

export const ADDRESS_LINE_ROLES = [
  "addressLine1",
  "addressLine2",
  "addressLine3",
  "addressLine4",
] as const satisfies readonly TargetRole[];
export type AddressLineRole = (typeof ADDRESS_LINE_ROLES)[number];

export const isAddressLine = (r: TargetRole): r is AddressLineRole =>
  (ADDRESS_LINE_ROLES as readonly TargetRole[]).includes(r);

/** NFKC, lower case, letters and digits only (any script). */
export function normaliseHeader(header: string): string {
  return header
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Stems of an address-line header: the stem alone takes the next free line, the stem followed by
 * 1 to 4 (or "line" words) names that line ("address2", "adresszeile3", "住所1").
 */
const ADDRESS_LINE_STEMS: readonly string[] = [
  // en
  "address",
  "addressline",
  "addr",
  "addrline",
  "adrline",
  "streetaddress",
  // de
  "adresse",
  "adresszeile",
  "anschrift",
  "anschriftzeile",
  // fr
  "ligneadresse",
  "adresseligne",
  // es
  "dirección",
  "direccion",
  "domicilio",
  "líneadirección",
  "lineadireccion",
  // nl
  "adres",
  "adresregel",
  // it
  "indirizzo",
  "rigaindirizzo",
  // ja
  "住所",
  "所在地",
];

/** Single-role aliases, already normalised. */
const ROLE_ALIASES: Readonly<Record<Exclude<TargetRole, AddressLineRole | "ignore">, string[]>> = {
  name: [
    // en
    "name",
    "company",
    "companyname",
    "supplier",
    "suppliername",
    "vendor",
    "vendorname",
    "payee",
    "payeename",
    "beneficiary",
    "beneficiaryname",
    "creditor",
    "creditorname",
    "debtor",
    "debtorname",
    "partyname",
    "accountname",
    "accountholder",
    "employee",
    "employeename",
    "fullname",
    // de
    "firma",
    "firmenname",
    "lieferant",
    "lieferantenname",
    "empfänger",
    "empfaenger",
    "kreditor",
    "kreditorname",
    "begünstigter",
    "beguenstigter",
    "kontoinhaber",
    "mitarbeiter",
    // fr
    "nom",
    "raisonsociale",
    "fournisseur",
    "nomfournisseur",
    "bénéficiaire",
    "beneficiaire",
    "société",
    "societe",
    "titulaire",
    // es
    "nombre",
    "razónsocial",
    "razonsocial",
    "proveedor",
    "nombreproveedor",
    "beneficiario",
    "empresa",
    "titular",
    // nl
    "naam",
    "bedrijfsnaam",
    "leverancier",
    "begunstigde",
    "rekeninghouder",
    // it
    "nome",
    "ragionesociale",
    "fornitore",
    "ditta",
    "intestatario",
    // ja
    "名前",
    "氏名",
    "名称",
    "会社名",
    "取引先",
    "取引先名",
    "仕入先",
    "仕入先名",
    "受取人",
    "受取人名",
  ],
  street: [
    "street",
    "streetname",
    "strasse",
    "straße",
    "str",
    "strassenname",
    "straßenname",
    "rue",
    "voie",
    "nomdevoie",
    "calle",
    "vía",
    "via",
    "straat",
    "straatnaam",
    "町名",
  ],
  buildingNumber: [
    "buildingnumber",
    "housenumber",
    "houseno",
    "streetnumber",
    "hausnummer",
    "hausnr",
    "numérodevoie",
    "numerodevoie",
    "numérodemaison",
    "númerodecalle",
    "numerodecalle",
    "número",
    "huisnummer",
    "huisnr",
    "numerocivico",
    "civico",
    "番地",
  ],
  postcode: [
    "postcode",
    "postalcode",
    "zip",
    "zipcode",
    "postcodenr",
    "plz",
    "postleitzahl",
    "codepostal",
    "cp",
    "códigopostal",
    "codigopostal",
    "cap",
    "郵便番号",
    "〒",
  ],
  town: [
    "town",
    "city",
    "locality",
    "townname",
    "ort",
    "stadt",
    "wohnort",
    "ville",
    "localité",
    "localite",
    "commune",
    "ciudad",
    "localidad",
    "población",
    "poblacion",
    "municipio",
    "plaats",
    "woonplaats",
    "stad",
    "città",
    "citta",
    "comune",
    "località",
    "localita",
    "市区町村",
    "市町村",
    "都市",
  ],
  region: [
    "region",
    "state",
    "province",
    "county",
    "countrysubdivision",
    "bundesland",
    "kanton",
    "région",
    "département",
    "departement",
    "provincia",
    "región",
    "estado",
    "comunidad",
    "provincie",
    "regio",
    "regione",
    "都道府県",
  ],
  country: [
    "country",
    "countrycode",
    "ctry",
    "nation",
    "land",
    "länderkennzeichen",
    "pays",
    "codepays",
    "país",
    "pais",
    "paese",
    "nazione",
    "国",
    "国名",
    "国コード",
  ],
  iban: ["iban", "ibancode", "ibannummer", "ibannumber", "ibanno"],
  account: [
    "account",
    "accountnumber",
    "accountno",
    "acct",
    "acctno",
    "bankaccount",
    "konto",
    "kontonummer",
    "kontonr",
    "compte",
    "numérodecompte",
    "numerodecompte",
    "cuenta",
    "númerodecuenta",
    "numerodecuenta",
    "rekening",
    "rekeningnummer",
    "conto",
    "numeroconto",
    "口座",
    "口座番号",
  ],
};

const SINGLE = new Map<string, TargetRole>(
  Object.entries(ROLE_ALIASES).flatMap(([role, list]) =>
    list.map((alias) => [alias, role as TargetRole] as const),
  ),
);

/** What a header names: a role, an address line by number, or the next free address line. */
export type HeaderMatch =
  | { readonly kind: "role"; readonly role: Exclude<TargetRole, AddressLineRole | "ignore"> }
  | { readonly kind: "line"; readonly line: 1 | 2 | 3 | 4 }
  | { readonly kind: "nextLine" };

/** The alias table's answer for one header, or undefined when it lists none. */
export function matchHeader(header: string): HeaderMatch | undefined {
  const h = normaliseHeader(header);
  if (h === "") return undefined;
  const role = SINGLE.get(h);
  if (role !== undefined) {
    return { kind: "role", role: role as Exclude<TargetRole, AddressLineRole | "ignore"> };
  }
  for (const stem of ADDRESS_LINE_STEMS) {
    if (h === stem) return { kind: "nextLine" };
    if (h.startsWith(stem)) {
      const rest = h.slice(stem.length);
      if (/^[1-4]$/.test(rest)) return { kind: "line", line: Number(rest) as 1 | 2 | 3 | 4 };
    }
  }
  return undefined;
}

/** Every alias the table holds (normalised), for the closed-table test. */
export function aliasCount(): number {
  return SINGLE.size + ADDRESS_LINE_STEMS.length;
}
