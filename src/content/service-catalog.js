// Master Service Catalog — single source of truth for the public service structure.
// Source: management-supplied "Service Maintenance — Master Service Catalog" (website content
// and implementation guide). Rules from that guide that this file and its renderers follow:
//   * The 15 numbered categories are the primary service structure; subheadings and individual
//     services render as page content / expandable sections.
//   * A prominent recurring services section links to the matching primary service pages
//     (no duplicate pages for the same service).
//   * Each service page carries a request-a-quote option.
//   * No pricing, warranties, guaranteed response times, trade-specific licensing claims, or
//     new service areas without management approval.
//   * No landscaping or irrigation services. Landscape litter pickup belongs to day porter only.

export const COMPANY_INTRO =
  'Service Maintenance has provided commercial property maintenance, repair and improvement services since 1992. As a licensed general contractor, we offer recurring maintenance, one-time repairs, preventative maintenance and commercial improvement projects through our in-house team and network of qualified, insured subcontractors. Specialized work is performed by appropriately licensed or certified providers where required.';

export const CLOSING_STATEMENT = {
  heading: 'One Company. Comprehensive Property Solutions.',
  body:
    'Whether you need recurring maintenance, a one-time repair, specialized trade services, emergency assistance or a commercial improvement project, Service Maintenance is your single point of contact. Do not see the service you need listed? Contact our team to discuss your property’s specific requirements.',
};

// Only the confirmed "Properties We Serve" list. The catalog's "additional property types to
// consider" (medical, hospitality, schools, etc.) must NOT be published until management confirms them.
export const PROPERTIES_SERVED = [
  'Retail properties, shopping centers and standalone retail buildings',
  'Commercial office buildings, office suites and business parks',
  'Warehouses and distribution centers',
  'Industrial properties, manufacturing facilities and industrial flex spaces',
  'Homeowners associations (HOAs) and housing community common areas',
];

export const SERVICE_CATEGORIES = [
  {
    num: '01',
    id: 'cleaning-day-porter',
    slug: '/services/day-porter-janitorial-cleaning/',
    title: 'Day Porter, Janitorial & Commercial Cleaning',
    shortTitle: 'Day Porter & Janitorial',
    queue: 'day_porter_sales',
    summary:
      'Recurring interior and exterior day porter, janitorial and commercial window cleaning that keeps common areas, restrooms, entries and parking areas presentable.',
    sections: [
      {
        heading: 'Day porter and janitorial',
        items: [
          'Recurring interior and exterior day porter; maintenance porter services',
          'Office, lobby, breakroom, restroom and common area cleaning',
          'Parking lot and landscape area litter removal; sidewalk, entrance, courtyard and patio cleaning',
          'Trash receptacle emptying, liner replacement, ashtray cleaning and sand replacement',
          'Dumpster enclosure cleaning; sweeping, mopping, vacuuming and dusting',
          'Restroom sanitizing and supply restocking; high-touch surface and spot cleaning',
          'Entry glass and frame cleaning; cobweb removal; stairwell and elevator common area cleaning',
          'Property inspections and maintenance issue reporting',
          'Warehouse floor cleaning',
          'One-time cleaning, move-in and move-out cleaning; customized recurring programs',
        ],
      },
      {
        heading: 'Commercial window cleaning',
        items: [
          'Recurring and one-time interior and exterior window cleaning',
          'Storefront, entry, common area and office building glass cleaning',
          'Window frame cleaning; high-rise window cleaning',
        ],
      },
    ],
  },
  {
    num: '02',
    id: 'pressure-washing',
    slug: '/services/pressure-washing-exterior-cleaning/',
    title: 'Pressure Washing & Exterior Cleaning',
    shortTitle: 'Pressure Washing',
    queue: 'day_porter_sales',
    summary:
      'Recurring and one-time pressure washing, soft washing and exterior surface cleaning for walkways, storefronts, parking areas, building exteriors and solar panels.',
    sections: [
      {
        heading: 'Surface cleaning',
        items: [
          'Recurring and one-time pressure washing',
          'Sidewalks, walkways, entrances, storefronts, courtyards and patios',
          'Parking lots, garages, stairwells and dumpster enclosures',
          'Trash receptacles and exterior common areas',
          'Building exterior washing and soft washing',
          'Concrete cleaning; oil and grease stain treatment; gum and graffiti removal',
          'Post-construction and post-storm exterior cleaning',
          'Solar panel cleaning',
        ],
      },
    ],
  },
  {
    num: '03',
    id: 'parking-lot-garage',
    slug: '/services/parking-lot-garage-services/',
    title: 'Parking Lot & Parking Garage Services',
    shortTitle: 'Parking Lot & Garage',
    queue: 'day_porter_sales',
    summary:
      'Parking lot and garage sweeping, striping and markings, parking equipment, garage maintenance and commercial signage.',
    sections: [
      {
        heading: 'Sweeping',
        items: [
          'Recurring and one-time parking lot and garage sweeping',
          'Retail, office, industrial, warehouse and distribution center sweeping',
          'Curb line cleaning and debris removal; post-construction and post-storm sweeping',
        ],
      },
      {
        heading: 'Striping and markings',
        items: [
          'New striping and restriping; parking stall numbering',
          'ADA markings, directional arrows, crosswalks and stencils',
          'Fire lanes, red and yellow curbs, loading zones, reserved and no-parking markings',
        ],
      },
      {
        heading: 'Parking equipment and garage maintenance',
        items: [
          'Parking block and wheel stop installation, replacement, removal and repair',
          'Speed bump installation and replacement; bollard installation, repair, replacement and painting',
          'Convex safety mirrors and clearance bars: installation, replacement and adjustments',
          'Garage wall painting, stairwell cleaning, exposed pipe cleaning and graffiti removal',
          'Garage drain cleaning and repairs; expansion joint replacement',
          'Parking lot and garage lighting, electrical, concrete and curb repairs',
          'One-time and recurring garage maintenance',
        ],
      },
      {
        heading: 'Commercial signage',
        items: [
          'Sign fabrication, installation, replacement, removal and mounting repairs',
          'Parking, ADA, reserved, fire lane, no-parking, directional, stop and clearance signs',
          'Signpost installation and replacement; sign straightening and adjustments',
        ],
      },
    ],
  },
  {
    num: '04',
    id: 'property-maintenance-engineering',
    slug: '/services/property-maintenance-building-engineer/',
    title: 'General Property Maintenance & Building Engineer Services',
    shortTitle: 'Property Maintenance & Building Engineer',
    queue: 'sales_estimating',
    summary:
      'Commercial handyman, preventative and corrective maintenance, tenant work orders, and full- or part-time on-site building engineer support.',
    sections: [
      {
        heading: 'General maintenance',
        items: [
          'Commercial handyman services; interior and exterior repairs',
          'Preventative and corrective maintenance; tenant and property management work orders',
          'Ceiling tile and light bulb replacement; light fixture cleaning and insect removal',
          'Minor plumbing and electrical repairs; door hardware and general fixture repairs',
          'Wall patching, painting touch-ups, graffiti removal and sign repairs',
          'Vacant suite maintenance; property damage repairs',
          'Commercial furniture assembly; appliance installation and removal; mailbox repairs and replacement',
          'Mounting boards, shelving and banners; cubicle installation and furniture relocation assistance',
          'General carpentry, lock repairs and air filter replacement',
          'Seasonal maintenance, equipment startup and shutdown services',
        ],
      },
      {
        heading: 'Building engineer and facility support',
        items: [
          'On-site building engineer services; scheduled facility maintenance',
          'Building system inspections and equipment condition monitoring',
          'Tenant work orders; lighting and plumbing maintenance; HVAC coordination',
          'Property condition reporting and maintenance deficiency identification',
          'Vendor access, escort and coordination; elevator service coordination',
          'Customized facility and preventative maintenance programs',
          'Full-time or part-time on-site building engineers',
          'Monitoring generators, pumps and boilers; building energy management and efficiency support',
          'Routine lighting, roofing and equipment inspections; building system emergency response',
        ],
      },
    ],
  },
  {
    num: '05',
    id: 'asphalt-concrete-masonry',
    slug: '/services/asphalt-concrete-masonry/',
    title: 'Asphalt, Concrete & Masonry',
    shortTitle: 'Asphalt, Concrete & Masonry',
    queue: 'sales_estimating',
    summary:
      'Asphalt repair and sealcoating, concrete installation and repair, warehouse slab work, block walls and custom masonry.',
    sections: [
      {
        heading: 'Asphalt and pavement',
        items: [
          'Asphalt installation, repairs, patching and pothole repairs',
          'Crack sealing, sealcoating, resurfacing and pavement restoration',
          'Pavement grinding and removal; commercial driveway and parking lot repairs',
          'Asphalt preventative maintenance',
        ],
      },
      {
        heading: 'Concrete and masonry',
        items: [
          'Concrete installation, repair, removal and replacement: sidewalks, walkways, slabs, curbs and pads',
          'Concrete crack repairs, trip hazard repairs, grinding, saw cutting and joint sealing',
          'Equipment and backflow pads; ADA ramps and accessibility improvements',
          'Block wall installation, repair and reconstruction; decorative block replacement',
          'Masonry and mortar joint repairs; retaining walls; dumpster enclosure walls',
          'Vehicle impact damage repairs; large-scale commercial concrete projects',
          'Warehouse floor slab cut-and-pour repairs; crack chasing and epoxy crack repairs for forklift traffic',
          'Warehouse tilt-up panel, column footing and control joint repairs, subject to engineered requirements',
          'Rebar-reinforced curb installation; light pole concrete base repair and reconstruction',
          'Concrete driveways; stamped and decorative concrete',
          'Perimeter block walls; brick, stone and block construction and repairs; pony walls and custom masonry features',
        ],
      },
    ],
  },
  {
    num: '06',
    id: 'electrical-lighting',
    slug: '/services/electrical-lighting/',
    title: 'Electrical & Lighting',
    shortTitle: 'Electrical & Lighting',
    queue: 'sales_estimating',
    summary:
      'Commercial electrical troubleshooting, repairs and upgrades, EV and forklift charging, and interior, exterior and parking lot lighting.',
    sections: [
      {
        heading: 'Electrical systems',
        items: [
          'Commercial electrical troubleshooting and repairs; preventative maintenance',
          'Outlets, switches, wiring and conduit repairs or replacement',
          'Electrical panels, circuit breakers and new circuits',
          'Underground electrical repairs and trenching',
          'EV charging station installation; emergency electrical repairs',
          'New wiring and rewiring; electrical panel upgrades; new conduits and lines from switchboards',
          'Forklift charging station installation; outlet, switch and dimmer installation',
          'Electrical code-related corrections and upgrades',
        ],
      },
      {
        heading: 'Lighting',
        items: [
          'Interior, exterior, parking lot and garage lighting maintenance',
          'Lamps, bulbs, ballasts, fixtures and wall packs: repair and replacement',
          'LED upgrades and complete conversions; security lighting',
          'Lighting timers and photocells; parking lot light pole installation and replacement',
          'Emergency lighting ballasts and LED driver replacement; warehouse, office and retail lighting upgrades',
        ],
      },
    ],
  },
  {
    num: '07',
    id: 'plumbing-sewer-drainage',
    slug: '/services/plumbing-sewer-drainage/',
    title: 'Plumbing, Sewer & Drainage',
    shortTitle: 'Plumbing, Sewer & Drainage',
    queue: 'sales_estimating',
    summary:
      'Commercial restroom plumbing, leak detection, water heaters, drain and sewer service, storm drains, drywells and backflow devices.',
    sections: [
      {
        heading: 'Plumbing',
        items: [
          'Commercial restroom plumbing; toilet, urinal, sink and faucet repairs and replacement',
          'Toilet unclogging; plumbing fixture replacement',
          'Leak investigation and professional leak detection; water line and water main repairs',
          'Water heater installation and replacement; preventative and emergency plumbing',
          'Cast iron, PVC and other pipe installation and repair; damaged pipe and valve replacement',
          'Bathtub and shower fixture installation and replacement; garbage disposal installation',
          'Water heater repairs; instant hot water system installation, repair and replacement',
          'Underground leak detection, excavation and repairs',
        ],
      },
      {
        heading: 'Sewer, drainage and backflow',
        items: [
          'Drain unclogging and cleaning; floor and garage drains',
          'Hydro jetting; sewer camera inspections; sewer line repairs and replacement',
          'Storm drain cleaning and repairs; drywell cleaning',
          'Backflow testing, certification, repairs and replacement',
          'Backflow protection cage and concrete pad installation and replacement',
          'Backflow device installation and maintenance',
        ],
      },
    ],
  },
  {
    num: '08',
    id: 'hvac-mechanical',
    slug: '/services/hvac-mechanical/',
    title: 'HVAC & Mechanical',
    shortTitle: 'HVAC & Mechanical',
    queue: 'sales_estimating',
    summary:
      'Commercial HVAC maintenance, repairs and replacement, rooftop units, ductwork, thermostats, evaporative coolers and ventilation.',
    sections: [
      {
        heading: 'Heating, cooling and ventilation',
        items: [
          'Commercial HVAC maintenance, troubleshooting and repairs',
          'Preventative maintenance, filter replacement and service agreements',
          'Heating and cooling system repairs; equipment and complete system replacement',
          'Rooftop unit installation and replacement',
          'Commercial duct cleaning; thermostat installation and replacement',
          'Refrigerant leak repairs; exhaust fan and ventilation repairs and replacement',
          'Emergency HVAC services',
          'Evaporative cooler installation, maintenance, seasonal startup and shutdown',
          'Ductwork installation; battery charger ventilation systems; air balancing',
          'Wi-Fi and programmable thermostats; replacement of HVAC consumables',
        ],
      },
    ],
  },
  {
    num: '09',
    id: 'roofing-waterproofing',
    slug: '/services/roofing-waterproofing-caulking/',
    title: 'Roofing, Waterproofing & Caulking',
    shortTitle: 'Roofing & Waterproofing',
    queue: 'sales_estimating',
    summary:
      'Roof cleaning, inspections and repairs, monsoon preparation, caulking and sealing, water intrusion investigation, gutters and downspouts.',
    sections: [
      {
        heading: 'Roof maintenance and repairs',
        items: [
          'Recurring and one-time roof cleaning; rooftop debris removal',
          'Pre- and post-monsoon cleaning; roof drains and scuppers',
          'Roof condition observations and professional inspections',
          'Roof leak investigation and repairs; membrane and flashing repairs',
          'Roof coatings and replacement; preventative programs and emergency repairs',
        ],
      },
      {
        heading: 'Waterproofing and sealing',
        items: [
          'Window, door and exterior building joint caulking and sealing',
          'Deteriorated sealant removal and replacement; concrete joint sealing',
          'Water intrusion investigation; commercial waterproofing and building envelope repairs',
          'Expansion joint replacement; gutter cleaning and repairs',
          'Downspout and collector box repairs and replacement',
        ],
      },
    ],
  },
  {
    num: '10',
    id: 'painting-drywall-flooring',
    slug: '/services/painting-drywall-stucco-flooring/',
    title: 'Painting, Drywall, Stucco & Flooring',
    shortTitle: 'Painting, Drywall & Flooring',
    queue: 'sales_estimating',
    summary:
      'Commercial interior and exterior painting, drywall and stucco repairs, ceilings, trim, flooring installation and recurring floor care.',
    sections: [
      {
        heading: 'Painting and surface restoration',
        items: [
          'Commercial interior and exterior painting; vacant suites and tenant improvements',
          'Garage, stairwell and common area painting; touch-ups and graffiti paint-over',
          'Curbs, bollards, fire hydrants, electrical cabinets and utility boxes',
          'Railings, gates, fences, doors, frames and dumpster enclosures',
          'Surface preparation, paint scraping and vandalism restoration',
        ],
      },
      {
        heading: 'Walls and ceilings',
        items: [
          'Drywall installation, patching, repair, replacement and texture matching',
          'Stucco repairs and patching; interior and exterior wall repairs',
          'Ceiling damage repairs; ceiling tiles and suspended ceiling repair and replacement',
          'Water-damaged drywall replacement; vacant suite and tenant move-out repairs',
          'Drywall hanging and finishing; acoustic ceiling installation and ceiling grid repairs',
          'Custom trim, crown molding, baseboards and woodwork finishes',
        ],
      },
      {
        heading: 'Flooring and floor care',
        items: [
          'Commercial flooring installation, repair, removal and replacement',
          'Tile, vinyl, luxury vinyl plank and carpet installation and repairs',
          'Baseboards and flooring transitions; floor leveling',
          'Carpet cleaning; tile and grout cleaning; stripping and waxing',
          'Floor buffing and polishing; epoxy flooring; concrete grinding and polishing',
          'Recurring floor care and tenant improvement flooring',
        ],
      },
    ],
  },
  {
    num: '11',
    id: 'doors-windows-security-it',
    slug: '/services/doors-windows-glass-security-it/',
    title: 'Doors, Windows, Glass, Security & IT',
    shortTitle: 'Doors, Glass, Security & IT',
    queue: 'sales_estimating',
    summary:
      'Commercial doors, storefront glass, overhead and roll-up doors, locksmith and access control, security cameras, networking and low-voltage cabling.',
    sections: [
      {
        heading: 'Doors and glazing',
        items: [
          'Commercial door and frame repair and replacement',
          'Door handles, closers, hardware and adjustments',
          'Commercial window repair and replacement; broken glass and storefront glass replacement',
          'Emergency board-up; window frame caulking; vinyl glazing replacement',
          'Weather sealing and leak investigation; damaged storefront repairs',
          'Window tinting and commercial window film',
          'Sectional and roll-up door repair and replacement for warehouses, garages and storage spaces',
          'Overhead door panels, springs, cables and openers; personnel (man) door hinges and crash bars',
          'Door weather seals and insulation; emergency temporary securing of warehouse doors',
        ],
      },
      {
        heading: 'Locksmith and security',
        items: [
          'Commercial locksmith services; lock repair, replacement and rekeying',
          'Master key systems; panic bar repair and replacement',
          'Electronic access control systems and repairs; gate access control',
          'Security camera installation and security system repairs',
          'Commercial door security improvements and hardware replacement',
        ],
      },
      {
        heading: 'IT, networking and low-voltage services',
        items: [
          'Wired and wireless network setup and maintenance; CAT6 data cabling and Ethernet installation',
          'Wireless access point installation; cable tray setup and network switch cleanup',
          'Starlink installation; surveillance camera systems and access control installation',
          'Keycard access systems and biometric access control',
        ],
      },
    ],
  },
  {
    num: '12',
    id: 'welding-fencing-structures',
    slug: '/services/welding-fencing-gates-structures/',
    title: 'Welding, Fencing, Gates & Exterior Structures',
    shortTitle: 'Welding, Fencing & Gates',
    queue: 'sales_estimating',
    summary:
      'On-site welding and custom fabrication, commercial fencing, automatic gates, carports, shade structures, bollards and protective cages.',
    sections: [
      {
        heading: 'Welding and fabrication',
        items: [
          'On-site commercial welding; custom metal fabrication',
          'Metal gates, fences, railings, handrails, bollards, posts and frames',
          'Metal brackets and damaged component replacement',
          'Structural metal repair coordination and vehicle impact repairs',
          'Mobile welding and custom fabrication of gates, fences and handrails',
          'Structural steel welding for forklift-damaged warehouse columns; repairs to engineer-approved designs and shoring coordination when required',
          'Concrete and steel reinforcement of columns and other structural components',
          'Custom fabrication and installation of protective cages for backflow devices and electrical junction boxes; corrosion-resistant metal finishes',
        ],
      },
      {
        heading: 'Fencing and gates',
        items: [
          'Commercial fence installation and repairs; chain-link and temporary fencing',
          'Dumpster enclosure gates; hinges, latches, welding and adjustments',
          'Automatic vehicle gates and operators; entrance and exit gate maintenance',
          'Safety loop installation, repair and resealing; photo eyes and safety sensors',
          'Radio receiver installation, remote programming and gate access control repairs',
        ],
      },
      {
        heading: 'Exterior structures',
        items: [
          'Carport installation, repairs, posts and component replacement',
          'Shade structure and awning installation and repairs',
          'Exterior metal structures and vehicle impact damage repairs',
          'Protective bollards and equipment protection cages',
          'Dumpster enclosure installation and repairs',
          'Covered parking structure framing and construction; rust-damaged column repairs using custom or prefabricated components',
          'Carport decking and fascia installation and replacement; painting and protective finishes',
          'Covered parking demolition, removal and storm damage repairs',
        ],
      },
    ],
  },
  {
    num: '13',
    id: 'construction-tenant-improvements',
    slug: '/services/construction-tenant-improvements/',
    title: 'Commercial Construction & Tenant Improvements',
    shortTitle: 'Construction & Tenant Improvements',
    queue: 'sales_estimating',
    summary:
      'General commercial contracting, tenant improvements, vacant suite turnovers, white box preparation, spec suites and multi-trade renovation projects.',
    sections: [
      {
        heading: 'Construction and renovation',
        items: [
          'General commercial contracting; tenant improvements and interior renovations',
          'Vacant suite preparation, tenant turnover and move-out repairs',
          'Commercial demolition; excavation, grading and trenching',
          'Structural repairs; commercial carpentry',
          'Cabinet installation and repairs; countertop installation',
          'Commercial restroom renovations; ADA accessibility improvements',
          'Drywall, painting, flooring, doors, hardware and ceiling improvements',
          'Electrical, plumbing and HVAC improvements',
          'Commercial property restoration; multi-trade projects and construction coordination',
          'Wood and steel framing; execution of architect- or engineer-approved designs',
          'Permitting and inspection coordination; building code and ADA compliance as applicable',
          'Tenant spec suites: design-build coordination, turnkey construction, functional layouts and fixture and finish installation',
          'White box preparation; removal of tenant-specific partitions, shelving and specialty equipment',
          'Cost-conscious leasing-show preparation: cleanup, neutral finishes, lighting, electrical, plumbing and ceiling grid repairs',
          'Tenant-specific lighting, power, plumbing and HVAC modifications; project schedule management',
        ],
      },
    ],
  },
  {
    num: '14',
    id: 'fire-safety-pest-specialty',
    slug: '/services/fire-life-safety-pest-control/',
    title: 'Fire & Life Safety, Pest & Specialty Services',
    shortTitle: 'Fire & Life Safety, Pest',
    queue: 'sales_estimating',
    summary:
      'Fire watch, extinguisher, sprinkler and alarm service, exit lighting and fire doors, plus commercial pest control and bird deterrents.',
    sections: [
      {
        heading: 'Fire and life safety',
        items: [
          'Fire watch services',
          'Fire extinguisher inspections and replacement',
          'Fire sprinkler and fire alarm inspections and repairs',
          'Emergency exit lighting repairs and replacement; exit signs',
          'Fire door repairs and panic hardware',
        ],
      },
      {
        heading: 'Pest and bird control',
        items: [
          'Commercial pest control and recurring programs; rodent control',
          'Bird and pigeon deterrents; bird netting and spikes',
          'Bird waste cleanup; bee removal',
        ],
      },
    ],
  },
  {
    num: '15',
    id: 'bulk-trash-restoration-emergency',
    slug: '/services/bulk-trash-restoration-emergency/',
    title: 'Bulk Trash, Restoration, Monsoon & Emergency Services',
    shortTitle: 'Bulk Trash, Restoration & Emergency',
    queue: 'sales_estimating',
    summary:
      'Bulk trash hauling and property cleanup, water, fire and storm damage restoration, and monsoon and emergency response.',
    sections: [
      {
        heading: 'Hauling and property cleanup',
        items: [
          'Bulk trash and illegal dumping cleanup; recurring and one-time removal',
          'Furniture, mattresses, appliances and shopping cart removal',
          'Parking lot, dumpster enclosure and commercial property debris removal',
          'Vacant suite cleanouts; tenant move-out and construction debris removal',
          'Abandoned property and homeless encampment cleanup; nonhazardous cleanup',
        ],
      },
      {
        heading: 'Restoration and environmental',
        items: [
          'Water extraction, water intrusion cleanup and water damage restoration',
          'Fire damage restoration; mold remediation; odor removal and biohazard cleanup',
          'Vandalism, property damage and storm damage restoration',
          'Damaged drywall and flooring removal and replacement',
          'Floodwater remediation and hazard removal',
        ],
      },
      {
        heading: 'Monsoon and emergency response',
        items: [
          'Pre- and post-storm property inspections; roof, scupper, storm drain and drywell cleaning',
          'Drainage obstruction and storm debris removal; post-storm sweeping and pressure washing',
          'Wind damage, damaged signage, fences and gates; broken windows and board-up',
          'Emergency commercial property repairs; vehicle impact and block wall damage',
          'Emergency plumbing, electrical, HVAC and roofing service coordination',
          'Property safety hazard mitigation, temporary securing and emergency vendor dispatch',
        ],
      },
    ],
  },
];

// Recurring service programs: each entry links to its primary category page (no duplicate pages).
export const RECURRING_PROGRAMS = {
  intro:
    'Offer customized service schedules based on property needs, client requirements and applicable regulations.',
  groups: [
    {
      heading: 'Recurring cleaning and exterior care',
      items: [
        { label: 'Interior and exterior day porter', category: 'cleaning-day-porter' },
        { label: 'Maintenance porter', category: 'cleaning-day-porter' },
        { label: 'Commercial janitorial', category: 'cleaning-day-porter' },
        { label: 'Parking lot and garage sweeping', category: 'parking-lot-garage' },
        { label: 'Pressure washing', category: 'pressure-washing' },
        { label: 'Window cleaning', category: 'cleaning-day-porter' },
        { label: 'Roof cleaning', category: 'roofing-waterproofing' },
        { label: 'Bulk trash removal', category: 'bulk-trash-restoration-emergency' },
        { label: 'Floor cleaning and maintenance', category: 'painting-drywall-flooring' },
        { label: 'Parking garage maintenance', category: 'parking-lot-garage' },
        { label: 'Property inspections', category: 'cleaning-day-porter' },
      ],
    },
    {
      heading: 'Recurring facility and specialty maintenance',
      items: [
        { label: 'Building engineer services', category: 'property-maintenance-engineering' },
        { label: 'Preventative building maintenance', category: 'property-maintenance-engineering' },
        { label: 'HVAC maintenance', category: 'hvac-mechanical' },
        { label: 'Plumbing maintenance', category: 'plumbing-sewer-drainage' },
        { label: 'Electrical and lighting maintenance', category: 'electrical-lighting' },
        { label: 'Pest control', category: 'fire-safety-pest-specialty' },
        { label: 'Fire and life safety maintenance based on applicable requirements', category: 'fire-safety-pest-specialty' },
        { label: 'Seasonal HVAC startup and shutdown', category: 'hvac-mechanical' },
        { label: 'Roof preventative maintenance programs', category: 'roofing-waterproofing' },
      ],
    },
  ],
};

export const RECURRING_PROGRAMS_ANCHOR = '/services/#recurring-programs';

// ---------------------------------------------------------------------------------------------
// Pre-catalog (legacy) service structure. It stays the public structure until the catalog is
// launched (all 15 catalog CMS pages published), and its ids stay valid forever because they are
// stored on existing inquiries, projects, campaigns, articles, analytics events and in Freshsales.
// ---------------------------------------------------------------------------------------------
export const LEGACY_SERVICE_FAMILIES = [
  { id: 'day-porter', label: 'Day porter services', pillar: 'Recurring property care', route: '/services/day-porter/', queue: 'day_porter_sales' },
  { id: 'recurring-property-care', label: 'Recurring property care', pillar: 'Recurring property care', route: '/services/recurring-property-care/', queue: 'day_porter_sales' },
  { id: 'building-engineer', label: 'Building engineer services', pillar: 'Recurring property care', route: '/services/building-engineer/', queue: 'sales_estimating', conditional: true },
  { id: 'commercial-maintenance', label: 'Commercial maintenance & repairs', pillar: 'Commercial maintenance and repairs', route: '/services/commercial-maintenance/', queue: 'sales_estimating' },
  { id: 'warehouse-repairs', label: 'Warehouse & industrial repairs', pillar: 'Commercial maintenance and repairs', route: '/services/warehouse-repairs/', queue: 'sales_estimating' },
  { id: 'exterior-site-maintenance', label: 'Exterior & site maintenance', pillar: 'Commercial maintenance and repairs', route: '/services/exterior-site-maintenance/', queue: 'sales_estimating' },
  { id: 'tenant-improvements', label: 'Tenant improvements & renovations', pillar: 'Tenant improvements and renovations', route: '/services/tenant-improvements/', queue: 'sales_estimating' },
  { id: 'tenant-move-outs', label: 'Tenant move-outs & make-ready', pillar: 'Tenant improvements and renovations', route: '/services/tenant-move-outs/', queue: 'sales_estimating' },
];

// Legacy id -> closest catalog category. Used for (a) 301 redirects of old URLs once the catalog
// is launched, (b) preselecting the quote form from old links, and (c) grouping/associating old
// records with catalog pages at READ time. Stored records are never rewritten.
// "provisional" = mapping awaiting management confirmation (content spans several categories).
export const LEGACY_SERVICE_MAP = {
  'day-porter': { category: 'cleaning-day-porter', slug: '/services/day-porter/', pageId: 'pg-day-porter' },
  'recurring-property-care': { category: 'cleaning-day-porter', slug: '/services/recurring-property-care/', pageId: 'pg-recurring-property-care', redirect: RECURRING_PROGRAMS_ANCHOR },
  'building-engineer': { category: 'property-maintenance-engineering', slug: '/services/building-engineer/', pageId: 'pg-building-engineer' },
  'commercial-maintenance': { category: 'property-maintenance-engineering', slug: '/services/commercial-maintenance/', pageId: 'pg-commercial-maintenance' },
  'warehouse-repairs': { category: 'property-maintenance-engineering', slug: '/services/warehouse-repairs/', pageId: 'pg-warehouse-repairs', provisional: true },
  'exterior-site-maintenance': { category: 'pressure-washing', slug: '/services/exterior-site-maintenance/', pageId: 'pg-exterior-site-maintenance', provisional: true },
  'tenant-improvements': { category: 'construction-tenant-improvements', slug: '/services/tenant-improvements/', pageId: 'pg-tenant-improvements' },
  'tenant-move-outs': { category: 'construction-tenant-improvements', slug: '/services/tenant-move-outs/', pageId: 'pg-tenant-move-outs' },
};

export const GENERAL_SERVICE_FAMILIES = [
  { id: 'procurement', label: 'Procurement / vendor documentation', pillar: 'Credentials & procurement', route: '/credentials/', queue: 'operations_admin' },
  { id: 'not-sure', label: 'Not sure / general commercial inquiry', pillar: 'General', route: '/request-proposal/', queue: 'general_monitored' },
];

export const CATALOG_SERVICE_FAMILIES = SERVICE_CATEGORIES.map((c) => ({
  id: c.id,
  label: `${c.num} ${c.title}`,
  pillar: 'Master service catalog',
  route: c.slug,
  queue: c.queue,
}));

export function catalogPageId(category) {
  return `pg-svc-${category.id}`;
}

export const CATALOG_PAGE_IDS = SERVICE_CATEGORIES.map(catalogPageId);

export function getCategoryById(id) {
  return SERVICE_CATEGORIES.find((c) => c.id === id) || null;
}

export function getCategoryBySlug(slug) {
  return SERVICE_CATEGORIES.find((c) => c.slug === slug) || null;
}

/** Legacy id -> catalog id; catalog/general/unknown ids are returned unchanged. */
export function resolveServiceId(id) {
  const raw = String(id || '').trim();
  if (LEGACY_SERVICE_MAP[raw]) return LEGACY_SERVICE_MAP[raw].category;
  return raw;
}

/** True when two stored service ids (legacy or catalog) refer to the same catalog category. */
export function serviceIdsMatch(a, b) {
  if (!a || !b) return false;
  return a === b || resolveServiceId(a) === resolveServiceId(b);
}

/** Human label for any known service id (legacy, catalog or general); falls back to the id. */
export function serviceLabel(id) {
  const raw = String(id || '');
  const found = [...CATALOG_SERVICE_FAMILIES, ...LEGACY_SERVICE_FAMILIES, ...GENERAL_SERVICE_FAMILIES].find((s) => s.id === raw);
  if (found) return found.label;
  // Service requests from existing customers carry this internal id (no catalog entry).
  if (raw === 'existing-service') return 'Service request (existing customer)';
  return raw;
}

/**
 * Public-facing label for a service id: the same as serviceLabel() but without the catalog number
 * ("Day Porter, Janitorial & Commercial Cleaning", not "01 Day Porter..."). PRD v1.0 §4.1: public
 * service listings carry no numerical prefixes. Admin screens keep serviceLabel() for reference.
 */
export function publicServiceLabel(id) {
  const category = getCategoryById(resolveServiceId(id));
  if (category && category.id === String(id || '')) return category.title;
  return serviceLabel(id).replace(/^\d{2}\s+/, '');
}

/** "Related services" shown on each catalog service page: three adjacent trades a property
 * manager commonly needs alongside that service. Only existing catalog categories are referenced
 * (no new service claims). Unknown ids fall back to the next categories in catalog order. */
export const RELATED_SERVICE_IDS = {
  'cleaning-day-porter': ['pressure-washing', 'parking-lot-garage', 'bulk-trash-restoration-emergency'],
  'pressure-washing': ['cleaning-day-porter', 'parking-lot-garage', 'roofing-waterproofing'],
  'parking-lot-garage': ['asphalt-concrete-masonry', 'pressure-washing', 'electrical-lighting'],
  'property-maintenance-engineering': ['hvac-mechanical', 'electrical-lighting', 'plumbing-sewer-drainage'],
  'asphalt-concrete-masonry': ['parking-lot-garage', 'welding-fencing-structures', 'construction-tenant-improvements'],
  'electrical-lighting': ['hvac-mechanical', 'property-maintenance-engineering', 'doors-windows-security-it'],
  'plumbing-sewer-drainage': ['hvac-mechanical', 'property-maintenance-engineering', 'bulk-trash-restoration-emergency'],
  'hvac-mechanical': ['electrical-lighting', 'plumbing-sewer-drainage', 'property-maintenance-engineering'],
  'roofing-waterproofing': ['painting-drywall-flooring', 'pressure-washing', 'bulk-trash-restoration-emergency'],
  'painting-drywall-flooring': ['construction-tenant-improvements', 'roofing-waterproofing', 'property-maintenance-engineering'],
  'doors-windows-security-it': ['welding-fencing-structures', 'electrical-lighting', 'property-maintenance-engineering'],
  'welding-fencing-structures': ['doors-windows-security-it', 'asphalt-concrete-masonry', 'parking-lot-garage'],
  'construction-tenant-improvements': ['painting-drywall-flooring', 'electrical-lighting', 'plumbing-sewer-drainage'],
  'fire-safety-pest-specialty': ['property-maintenance-engineering', 'doors-windows-security-it', 'electrical-lighting'],
  'bulk-trash-restoration-emergency': ['roofing-waterproofing', 'plumbing-sewer-drainage', 'cleaning-day-porter'],
};

export function relatedServiceCategories(id, count = 3) {
  const picked = (RELATED_SERVICE_IDS[id] || []).map((rid) => SERVICE_CATEGORIES.find((c) => c.id === rid)).filter(Boolean);
  const idx = SERVICE_CATEGORIES.findIndex((c) => c.id === id);
  for (let i = 1; picked.length < count && i < SERVICE_CATEGORIES.length; i++) {
    const c = SERVICE_CATEGORIES[(Math.max(idx, 0) + i) % SERVICE_CATEGORIES.length];
    if (c.id !== id && !picked.includes(c)) picked.push(c);
  }
  return picked.slice(0, count);
}

/** Featured services on the home page (PRD v1.0 §4.1). These cover the PRD's example needs:
 * cleaning, HVAC/AC, plumbing, roof cleaning and carports, plus pressure washing. */
export const FEATURED_SERVICE_IDS = [
  'cleaning-day-porter',
  'hvac-mechanical',
  'plumbing-sewer-drainage',
  'roofing-waterproofing',
  'welding-fencing-structures',
  'pressure-washing',
];

export function legacyRedirectDestination(legacyId) {
  const entry = LEGACY_SERVICE_MAP[legacyId];
  if (!entry) return null;
  return entry.redirect || getCategoryById(entry.category).slug;
}

export function legacyEntryBySlug(slug) {
  const found = Object.entries(LEGACY_SERVICE_MAP).find(([, entry]) => entry.slug === slug);
  return found ? { legacyId: found[0], ...found[1] } : null;
}

/**
 * All service-page slugs that should be treated as the same page for campaign targeting:
 * a catalog page also matches campaigns aimed at the legacy pages that map to it, and a legacy
 * page also matches campaigns aimed at its catalog category page.
 */
export function equivalentServiceSlugs(slug) {
  const out = new Set([slug]);
  const category = getCategoryBySlug(slug);
  const legacy = legacyEntryBySlug(slug);
  const categoryId = category ? category.id : legacy ? legacy.category : null;
  if (!categoryId) return [...out];
  out.add(getCategoryById(categoryId).slug);
  for (const entry of Object.values(LEGACY_SERVICE_MAP)) {
    if (entry.category === categoryId) out.add(entry.slug);
  }
  return [...out];
}

/** Every public service page slug (catalog + legacy) for admin campaign targeting dropdowns. */
export const ALL_SERVICE_PAGE_OPTIONS = [
  ...SERVICE_CATEGORIES.map((c) => ({ value: c.slug, label: `${c.num} ${c.title}`, group: 'Master Service Catalog (draft until launch)' })),
  ...LEGACY_SERVICE_FAMILIES.map((s) => ({ value: s.route, label: s.label, group: 'Current service pages (pre-catalog)' })),
];

/** Every service id for admin project/article/campaign dropdowns, grouped. */
export const ALL_SERVICE_ID_OPTIONS = [
  ...CATALOG_SERVICE_FAMILIES.map((s) => ({ value: s.id, label: s.label, group: 'Master Service Catalog' })),
  ...LEGACY_SERVICE_FAMILIES.map((s) => ({ value: s.id, label: s.label, group: 'Pre-catalog services' })),
  ...GENERAL_SERVICE_FAMILIES.map((s) => ({ value: s.id, label: s.label, group: 'General' })),
];

// Quote-form property types, labelled and ordered as the Master Service Catalog "Properties We Serve"
// (the five confirmed types, one option each). 'other-commercial' is a catch-all for "Do not see the
// service you need listed? Contact our team" and does not advertise a property type.
export const PROPERTY_TYPE_OPTIONS = [
  { value: 'retail', label: 'Retail property, shopping center or standalone retail building' },
  { value: 'office', label: 'Commercial office building, office suite or business park' },
  { value: 'warehouse-distribution', label: 'Warehouse or distribution center' },
  { value: 'industrial-manufacturing', label: 'Industrial property, manufacturing facility or industrial flex space' },
  { value: 'hoa', label: 'Homeowners association (HOA) or community common area' },
  { value: 'other-commercial', label: 'Other commercial property' },
];

// Retired quote-form values: no longer offered, but still accepted and kept as stored so existing
// inquiries, property records and CRM notes stay valid (and a form opened before the change still submits).
// 'warehouse-industrial' = the former combined warehouse / industrial option.
export const LEGACY_PROPERTY_TYPE_VALUES = ['warehouse-industrial'];
