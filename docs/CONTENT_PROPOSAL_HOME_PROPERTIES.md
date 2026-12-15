# Proposed Content: Homepage & Property Pages (Master Service Catalog)

Status: **proposal for management review — not applied to the website.**
Wording is taken from, or restricted to, the Master Service Catalog. Items marked
**[PENDING]** depend on decisions management has not confirmed and must not be published as-is.

How to apply after approval: an Approver & Publisher pastes the approved text into Admin → Pages
(hero, summary, meta, body fields) for each page and publishes through the normal workflow. Items
marked *(code)* are fixed in templates and need a small developer change.

---

## 1. Homepage (`/`, CMS page `pg-home`)

| Field | Current | Proposed |
|---|---|---|
| Meta title | Commercial Property Maintenance in Greater Phoenix \| Service Maintenance | Commercial Property Maintenance, Repair & Improvement Services \| Service Maintenance **[PENDING: add service area only if confirmed]** |
| Meta description | Day porter services, building repairs, and tenant improvements… Roots dating to 1989. | Recurring maintenance, one-time repairs, preventative maintenance and commercial improvement projects for retail, office, warehouse, industrial and HOA properties. One point of contact. |
| Hero headline | Commercial maintenance. Carefully managed. | One Company. Comprehensive Property Solutions. |
| Hero summary | Day porter services, building repairs, and tenant improvements… | Recurring maintenance, one-time repairs, preventative maintenance and commercial improvement projects through our in-house team and network of qualified, insured subcontractors. |
| Hero CTA | Request a proposal | Request a Quote **[PENDING: site-wide CTA wording decision]** |
| Hero eyebrow *(code)* | Commercial Property Services — Greater Phoenix | Commercial Property Services **[PENDING: service area]** |
| Trust pill *(code)* | Based in Tempe, AZ (Roots to 1989) | **[PENDING: founding year 1989 vs 1992]** |
| Trust pill *(code)* | Arizona ROC Licensed | "Licensed General Contractor" (catalog wording; avoids trade-specific licensing claims) |

**Home FAQ** *(code)* — proposed replacements:

- *What types of properties do you serve?* — Retail properties, shopping centers and standalone
  retail buildings; commercial office buildings, office suites and business parks; warehouses and
  distribution centers; industrial properties, manufacturing facilities and industrial flex spaces;
  and homeowners associations (HOAs) and housing community common areas. *(already live)*
- *What services do you offer?* — Fifteen service categories, from day porter, janitorial and
  pressure washing to electrical, plumbing, HVAC, roofing, construction and tenant improvements,
  plus recurring service programs and emergency response.
- *Do you offer recurring service?* — Yes. We offer customized service schedules based on property
  needs, client requirements and applicable regulations.
- *I don't see the service I need.* — Contact our team to discuss your property's specific
  requirements.
- Keep the existing "no automated estimates or guaranteed dispatch times" answer (consistent with
  the catalog's no-guarantee rule).

The Services grid, Recurring Service Programs section and closing statement switch automatically
when the catalog is launched (already implemented).

## 2. Properties overview (`/properties/`, CMS page `pg-properties`)

| Field | Proposed |
|---|---|
| Hero headline | Properties We Serve |
| Hero summary | Retail, office, warehouse and distribution, industrial, and HOA properties — one point of contact for recurring maintenance, repairs and improvement projects. |
| Meta description | Commercial property services for retail centers, office buildings, warehouses, industrial facilities and HOA common areas. |

**Property cards** *(code)* — proposed five cards, matching the catalog list exactly:

| Card | Proposed description | Example services (from the catalog) |
|---|---|---|
| Retail Properties | Shopping centers and standalone retail buildings. | Day porter and parking lot sweeping; pressure washing; storefront glass; parking lot striping and signage |
| Commercial Offices | Office buildings, office suites and business parks. | Janitorial; building engineer services; tenant improvements; HVAC, electrical and plumbing maintenance |
| Warehouses & Distribution Centers | Warehouses and distribution centers. | Warehouse floor cleaning and slab repairs; roll-up and overhead doors; forklift charging stations; dock-area concrete |
| Industrial Properties | Manufacturing facilities and industrial flex spaces. | Structural steel welding for damaged columns; electrical and lighting upgrades; protective bollards and cages |
| HOAs & Community Common Areas | Homeowners associations and housing community common areas. | Common-area porter and litter removal; pressure washing; lighting; fencing, gates and access control |

Remove from the cards: "active-bay scrim & ceiling insulation" (not in the catalog) and the
"Property Management Portfolios" card **[PENDING: management to confirm whether portfolio
management stays as a separate audience page `/property-managers/`]**.

**Do not add** the catalog's "additional property types to consider" (medical, mixed-use, parking
facilities, self-storage, hotels, restaurants, schools, government, dealerships, data centers,
recreation) until management confirms service availability.

## 3. Individual property pages

| Page | Proposed hero headline | Notes |
|---|---|---|
| `/properties/industrial-warehouses/` | Warehouses, distribution centers and industrial properties | Replace "scrim & insulation" scope with catalog items (slab repairs, roll-up doors, welding, forklift charging) |
| `/properties/retail-centers/` | Retail properties and shopping centers | Keep day porter focus; add pressure washing, sweeping, striping, signage |
| `/properties/commercial-offices/` | Commercial office buildings and business parks | Add building engineer services and janitorial |
| New: `/properties/hoa-communities/` | HOA and community common areas | **[PENDING: approve creating this page]** — needs a CMS page (developer adds template record) |

## 4. Pending business claims (not to be published until confirmed)

1. Founding year — catalog "since 1992" vs site "roots date to 1989".
2. Service area — "Greater Phoenix" and city list.
3. Photographs — no category or property photos are invented; generic illustrations remain.
4. Site-wide CTA — "Request a proposal" → "Request a Quote".
5. Whether "Arizona ROC Licensed" wording stays (company-level license, not trade-specific).
