// Seed data for the Saathi demo. Realistic Indian field-service jobs (AC / appliance),
// built fresh each time the server starts or /api/reset is called, so every job is "today".

const IST_OFFSET_MIN = 330;

function todayIST(now = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MIN * 60000);
  return ist.toISOString().slice(0, 10); // YYYY-MM-DD
}

// Build an ISO timestamp for today at HH:MM IST.
function istTimeToday(hhmm, now = new Date()) {
  const [h, m] = hhmm.split(':').map(Number);
  const date = todayIST(now);
  return new Date(`${date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`).toISOString();
}

const technicians = [
  {
    id: 'T001',
    name: 'Ravi Patil',
    phone: '+91 98200 11223',
    city: 'Mumbai',
    preferredLanguage: 'mr-IN',
    languages: ['Marathi', 'Hindi'],
    skills: ['AC', 'Refrigerator', 'Washing Machine'],
    base: { label: 'Andheri East service hub', lat: 19.1136, lng: 72.8697 },
  },
  {
    id: 'T002',
    name: 'Imran Shaikh',
    phone: '+91 98220 44556',
    city: 'Pune',
    preferredLanguage: 'hi-IN',
    languages: ['Hindi', 'Marathi'],
    skills: ['AC', 'Water Purifier', 'Microwave'],
    base: { label: 'Kothrud service hub', lat: 18.5074, lng: 73.8077 },
  },
  {
    id: 'T003',
    name: 'Suresh Yadav',
    phone: '+91 98670 77889',
    city: 'Thane',
    preferredLanguage: 'hi-IN',
    languages: ['Hindi'],
    skills: ['AC', 'Geyser', 'Refrigerator'],
    base: { label: 'Thane West service hub', lat: 19.2183, lng: 72.9781 },
  },
];

// priority: critical | high | medium | low
const rawRequests = [
  // ---------- Ravi Patil, Mumbai western suburbs ----------
  {
    technicianId: 'T001', priority: 'critical', slot: ['09:00', '11:00'], slaDue: '11:00',
    appliance: 'Split AC', brand: 'Voltas', model: '1.5T 5-star Inverter',
    issue: 'AC not cooling, outdoor unit tripping MCB',
    category: 'Repair', warranty: 'AMC',
    customer: { name: 'Meena Deshmukh', phone: '+91 98191 23450', language: 'Marathi',
      address: 'Flat 302, Sai Darshan CHS, Gundavali, Andheri East, Mumbai 400069',
      landmark: 'Near Andheri East metro station', lat: 19.1155, lng: 72.8545 },
    notes: 'Senior citizen at home. Call before arriving.',
  },
  {
    technicianId: 'T001', priority: 'high', slot: ['10:00', '12:00'], slaDue: '13:00',
    appliance: 'Refrigerator', brand: 'LG', model: '260L Double Door',
    issue: 'Fridge not cooling, compressor making clicking sound',
    category: 'Repair', warranty: 'In warranty',
    customer: { name: 'Arjun Mehta', phone: '+91 98330 56781', language: 'Hindi',
      address: 'B-1104, Lokhandwala Residency, Lokhandwala Complex, Andheri West, Mumbai 400053',
      landmark: 'Opposite Infiniti Mall', lat: 19.1410, lng: 72.8296 },
    notes: 'Bring compressor relay and overload protector.',
  },
  {
    technicianId: 'T001', priority: 'medium', slot: ['12:00', '14:00'], slaDue: '17:00',
    appliance: 'Window AC', brand: 'Blue Star', model: '1.5T 3-star',
    issue: 'Water leaking from front panel',
    category: 'Repair', warranty: 'Out of warranty',
    customer: { name: 'Fatima Khan', phone: '+91 99200 34512', language: 'Hindi',
      address: 'Room 14, Gulmohar Chawl, Marol Pipeline, Andheri East, Mumbai 400059',
      landmark: 'Behind Marol Naka bus stop', lat: 19.1197, lng: 72.8826 },
    notes: 'Narrow lane, park two-wheeler at main road.',
  },
  {
    technicianId: 'T001', priority: 'low', slot: ['15:00', '17:00'], slaDue: '20:00',
    appliance: 'Split AC', brand: 'Daikin', model: '1T Inverter',
    issue: 'Routine AMC service: filter cleaning and gas pressure check',
    category: 'Preventive maintenance', warranty: 'AMC',
    customer: { name: 'Rohit Iyer', phone: '+91 98674 22109', language: 'English',
      address: '7th floor, Orbit Tower, Powai, Mumbai 400076',
      landmark: 'Near Hiranandani Gardens bus depot', lat: 19.1176, lng: 72.9060 },
    notes: 'Office premises. Security desk needs technician ID.',
  },
  {
    technicianId: 'T001', priority: 'high', slot: ['13:00', '15:00'], slaDue: '16:00',
    appliance: 'Washing Machine', brand: 'Samsung', model: '7kg Front Load',
    issue: 'Drum not spinning, error code 4C',
    category: 'Repair', warranty: 'In warranty',
    customer: { name: 'Priya Nair', phone: '+91 98923 66710', language: 'English',
      address: 'A-203, Shree Krishna Apartments, Vile Parle East, Mumbai 400057',
      landmark: 'Near Parle-G factory gate', lat: 19.1009, lng: 72.8494 },
    notes: '',
  },
  {
    technicianId: 'T001', priority: 'medium', slot: ['16:00', '18:00'], slaDue: '19:00',
    appliance: 'Split AC', brand: 'Voltas', model: '2T Inverter',
    issue: 'New AC installation with 10 ft copper piping',
    category: 'Installation', warranty: 'New purchase',
    customer: { name: 'Sanjay Kulkarni', phone: '+91 97690 88123', language: 'Marathi',
      address: 'Bungalow 5, Juhu Tara Road, Juhu, Mumbai 400049',
      landmark: 'Near Juhu Beach, Gandhigram Road', lat: 19.0990, lng: 72.8265 },
    notes: 'Core cutting needed. Customer has the outdoor stand.',
  },

  // ---------- Imran Shaikh, Pune ----------
  {
    technicianId: 'T002', priority: 'critical', slot: ['09:00', '11:00'], slaDue: '11:30',
    appliance: 'Split AC', brand: 'Hitachi', model: '1.5T Inverter',
    issue: 'Clinic AC stopped working, vaccine room temperature rising',
    category: 'Repair', warranty: 'AMC',
    customer: { name: 'Dr. Kavita Joshi (Joshi Clinic)', phone: '+91 98220 10101', language: 'Marathi',
      address: 'Shop 3, Paud Road, Kothrud, Pune 411038',
      landmark: 'Opposite Vanaz metro station', lat: 18.5072, lng: 73.8040 },
    notes: 'Business-critical. Escalate if not fixed in one visit.',
  },
  {
    technicianId: 'T002', priority: 'medium', slot: ['11:00', '13:00'], slaDue: '17:00',
    appliance: 'Water Purifier', brand: 'Kent', model: 'Grand+ RO',
    issue: 'Filter replacement due, water tastes salty',
    category: 'Preventive maintenance', warranty: 'AMC',
    customer: { name: 'Anil Gaikwad', phone: '+91 98500 23232', language: 'Marathi',
      address: 'Flat 12, Shubham Heights, Karve Nagar, Pune 411052',
      landmark: 'Near Karve Nagar bus stop', lat: 18.4891, lng: 73.8203 },
    notes: 'Carry sediment + carbon + RO membrane kit.',
  },
  {
    technicianId: 'T002', priority: 'high', slot: ['12:00', '14:00'], slaDue: '15:00',
    appliance: 'Split AC', brand: 'LG', model: '1.5T Dual Inverter',
    issue: 'Indoor unit making loud noise and smelling burnt',
    category: 'Repair', warranty: 'In warranty',
    customer: { name: 'Sneha Kapoor', phone: '+91 99230 45678', language: 'Hindi',
      address: 'C-501, Panchsheel Towers, Baner Road, Baner, Pune 411045',
      landmark: 'Near Balewadi High Street', lat: 18.5590, lng: 73.7868 },
    notes: 'Possible fan motor issue. Safety check first.',
  },
  {
    technicianId: 'T002', priority: 'low', slot: ['15:00', '17:00'], slaDue: '20:00',
    appliance: 'Microwave', brand: 'IFB', model: '25L Convection',
    issue: 'Display not working, buttons unresponsive',
    category: 'Repair', warranty: 'Out of warranty',
    customer: { name: 'Rahul Bhosale', phone: '+91 97300 11122', language: 'Marathi',
      address: 'House 44, Erandwane, Near Deccan Gymkhana, Pune 411004',
      landmark: 'Behind Garware College', lat: 18.5089, lng: 73.8336 },
    notes: 'Estimate approval needed before replacing PCB.',
  },

  // ---------- Suresh Yadav, Thane ----------
  {
    technicianId: 'T003', priority: 'high', slot: ['10:00', '12:00'], slaDue: '13:00',
    appliance: 'Geyser', brand: 'Racold', model: '25L Storage',
    issue: 'Geyser tripping and water not heating',
    category: 'Repair', warranty: 'In warranty',
    customer: { name: 'Lakshmi Reddy', phone: '+91 98197 33344', language: 'Hindi',
      address: 'Flat 901, Hiranandani Estate, Ghodbunder Road, Thane West 400607',
      landmark: 'Near Hypercity', lat: 19.2575, lng: 72.9750 },
    notes: 'Check thermostat and heating element.',
  },
  {
    technicianId: 'T003', priority: 'medium', slot: ['13:00', '15:00'], slaDue: '18:00',
    appliance: 'Split AC', brand: 'Carrier', model: '1.5T',
    issue: 'Gas top-up and general service',
    category: 'Preventive maintenance', warranty: 'Out of warranty',
    customer: { name: 'Vikram Singh', phone: '+91 98920 55566', language: 'Hindi',
      address: 'B-12, Vasant Vihar, Pokhran Road 2, Thane West 400610',
      landmark: 'Near Vasant Vihar school', lat: 19.2232, lng: 72.9645 },
    notes: '',
  },
];

// Customer "happy code" for each job, in seed order. In a real system it is sent to the
// customer by SMS; in the demo it is shown on the job screen so you can say it.
const DEMO_OTPS = ['4821', '7356', '1940', '5583', '2604', '9172', '3418', '6250', '8037', '1765', '4492', '5309'];

function buildData(now = new Date()) {
  const date = todayIST(now);
  const custMap = new Map();
  const customers = [];
  const requests = rawRequests.map((r, i) => {
    let cust = custMap.get(r.customer.name);
    if (!cust) {
      cust = { id: `C${String(customers.length + 1).padStart(3, '0')}`, ...r.customer };
      custMap.set(r.customer.name, cust);
      customers.push(cust);
    }
    const id = `SR-${date.replace(/-/g, '').slice(2)}-${String(i + 1).padStart(3, '0')}`;
    return {
      id,
      technicianId: r.technicianId,
      customerId: cust.id,
      scheduledDate: date,
      slotStart: istTimeToday(r.slot[0], now),
      slotEnd: istTimeToday(r.slot[1], now),
      slotLabel: `${r.slot[0]} to ${r.slot[1]}`,
      slaDueAt: istTimeToday(r.slaDue, now),
      priority: r.priority,
      status: 'assigned',
      appliance: r.appliance,
      brand: r.brand,
      model: r.model,
      issue: r.issue,
      category: r.category,
      warranty: r.warranty,
      dispatcherNotes: r.notes,
      customerOtp: DEMO_OTPS[i % DEMO_OTPS.length],
      proofs: [],
      abort: null,
      technicianNotes: [],
      history: [{ at: now.toISOString(), status: 'assigned', by: 'dispatcher', note: 'Job assigned' }],
      completion: null,
    };
  });
  const techs = technicians.map((t) => ({ ...t, currentLocation: { ...t.base, updatedAt: now.toISOString() } }));
  return { technicians: techs, customers, requests };
}

module.exports = { buildData, todayIST };
