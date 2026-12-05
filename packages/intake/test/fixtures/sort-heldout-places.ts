import { PortResolver, type PortRow } from '@spot/kernel';

/**
 * THE PLACES THE HELD-OUT HARNESS KNOWS. Production reads the whole UN/LOCODE table (about 100,000 places) from the database; this repository holds no copy of it, so the harness uses a general list of
 * the world's busier ports, airports and trade cities (chosen BEFORE any held-out mail was read, from general knowledge, not from any fixture). A route in a mail that names a place missing from this
 * list is therefore invisible to the harness although the production table would know it: read a miss of the route sign with that in mind (docs/records/SORTER-HELDOUT.md says so).
 * [code, name, iata (the IATA code when a city's airport is the place), kind]: S = sea port, A = airport city, B = both.
 */
type K = 'S' | 'A' | 'B';
const P: Array<[string, string, string | null, K]> = [
  // Gulf and the Middle East
  ['AEJEA', 'Jebel Ali', null, 'S'], ['AEDXB', 'Dubai', 'DXB', 'B'], ['AEAUH', 'Abu Dhabi', 'AUH', 'B'], ['AESHJ', 'Sharjah', 'SHJ', 'B'], ['AEFJR', 'Fujairah', 'FJR', 'B'], ['AEKLF', 'Khalifa Port', null, 'S'], ['AERKT', 'Ras Al Khaimah', 'RKT', 'B'],
  ['QADOH', 'Doha', 'DOH', 'B'], ['QAHMD', 'BGN/PCGN1956 - HAMAD', null, 'S'], ['SAJED', 'Jeddah', 'JED', 'B'], ['SADMM', 'Dammam', 'DMM', 'B'], ['SARUH', 'Riyadh', 'RUH', 'A'], ['SAYNB', 'Yanbu', null, 'S'], ['SAJUB', 'Jubail', null, 'S'],
  ['OMSLL', 'Salalah', 'SLL', 'B'], ['OMSOH', 'Sohar', null, 'S'], ['OMMCT', 'Muscat', 'MCT', 'B'], ['OMDQM', 'Duqm', null, 'S'], ['KWKWI', 'Kuwait', 'KWI', 'B'], ['KWSWK', 'Shuwaikh', null, 'S'], ['BHBAH', 'Bahrain', 'BAH', 'B'], ['BHKBS', 'Khalifa Bin Salman', null, 'S'],
  ['IQUQR', 'Umm Qasr', null, 'S'], ['IQBSR', 'Basra', 'BSR', 'B'], ['IQBGW', 'Baghdad', 'BGW', 'A'], ['IQEBL', 'Erbil', 'EBL', 'A'], ['JOAQJ', 'Aqaba', 'AQJ', 'B'], ['JOAMM', 'Amman', 'AMM', 'A'], ['LBBEY', 'Beirut', 'BEY', 'B'], ['ILHFA', 'Haifa', null, 'S'], ['ILASH', 'Ashdod', null, 'S'],
  ['IRBND', 'Bandar Abbas', 'BND', 'B'], ['YEADE', 'Aden', 'ADE', 'B'], ['SYLTK', 'Latakia', null, 'S'], ['TRIST', 'Istanbul', 'IST', 'B'], ['TRMER', 'Mersin', null, 'S'], ['TRIZM', 'Izmir', 'ADB', 'B'], ['TRAMB', 'Ambarli', null, 'S'],
  // Africa
  ['EGALY', 'Alexandria', 'ALY', 'B'], ['EGPSD', 'Port Said', null, 'S'], ['EGSOK', 'Sokhna', null, 'S'], ['EGCAI', 'Cairo', 'CAI', 'A'], ['EGDAM', 'Damietta', null, 'S'], ['SDPZU', 'Port Sudan', 'PZU', 'B'], ['SDKRT', 'Khartoum', 'KRT', 'A'],
  ['KEMBA', 'Mombasa', 'MBA', 'B'], ['KENBO', 'Nairobi', 'NBO', 'A'], ['TZDAR', 'Dar es Salaam', 'DAR', 'B'], ['UGEBB', 'Entebbe', 'EBB', 'A'], ['UGKLA', 'Kampala', null, 'A'], ['DJJIB', 'Djibouti', 'JIB', 'B'], ['ETADD', 'Addis Ababa', 'ADD', 'A'], ['SOMGQ', 'Mogadishu', 'MGQ', 'B'],
  ['RWKGL', 'Kigali', 'KGL', 'A'], ['ZMLUN', 'Lusaka', 'LUN', 'A'], ['ZWHRE', 'Harare', 'HRE', 'A'], ['MZMPM', 'Maputo', 'MPM', 'B'], ['MZBEW', 'Beira', null, 'S'], ['ZADUR', 'Durban', 'DUR', 'B'], ['ZACPT', 'Cape Town', 'CPT', 'B'], ['ZAJNB', 'Johannesburg', 'JNB', 'A'],
  ['NGLOS', 'Lagos', 'LOS', 'B'], ['GHTEM', 'Tema', null, 'S'], ['GHACC', 'Accra', 'ACC', 'A'], ['CIABJ', 'Abidjan', 'ABJ', 'B'], ['SNDKR', 'Dakar', 'DKR', 'B'], ['MACAS', 'Casablanca', 'CMN', 'B'], ['MATNG', 'Tangier', null, 'S'], ['DZALG', 'Algiers', 'ALG', 'B'], ['TNTUN', 'Tunis', 'TUN', 'B'], ['LYTIP', 'Tripoli', 'TIP', 'B'],
  ['AOLAD', 'Luanda', 'LAD', 'B'], ['CMDLA', 'Douala', 'DLA', 'B'], ['TGLFW', 'Lome', 'LFW', 'B'], ['MGTMM', 'Toamasina', null, 'S'], ['MUPLU', 'Port Louis', 'MRU', 'B'], ['CDKIN', 'Kinshasa', 'FIH', 'A'],
  // South Asia
  ['PKKHI', 'Karachi', 'KHI', 'B'], ['PKBQM', 'Port Qasim', null, 'S'], ['PKLHE', 'Lahore', 'LHE', 'A'], ['PKISB', 'Islamabad', 'ISB', 'A'], ['PKMUX', 'Multan', null, 'A'], ['INNSA', 'Nhava Sheva', null, 'S'], ['INBOM', 'Mumbai', 'BOM', 'B'], ['INMUN', 'Mundra', null, 'S'], ['INMAA', 'Chennai', 'MAA', 'B'],
  ['INDEL', 'Delhi', 'DEL', 'A'], ['INCOK', 'Cochin', 'COK', 'B'], ['INCCU', 'Kolkata', 'CCU', 'B'], ['INBLR', 'Bangalore', 'BLR', 'A'], ['INHYD', 'Hyderabad', 'HYD', 'A'], ['INAMD', 'Ahmedabad', 'AMD', 'A'], ['INVTZ', 'Visakhapatnam', null, 'S'], ['LKCMB', 'Colombo', 'CMB', 'B'],
  ['BDCGP', 'Chittagong', 'CGP', 'B'], ['BDDAC', 'Dhaka', 'DAC', 'A'], ['NPKTM', 'Kathmandu', 'KTM', 'A'], ['AFKBL', 'Kabul', 'KBL', 'A'], ['MVMLE', 'Male', 'MLE', 'B'],
  // East and South-East Asia
  ['CNSGH', 'Shanghai', 'PVG', 'B'], ['CNNGB', 'Ningbo', 'NGB', 'B'], ['CNSZX', 'Shenzhen', 'SZX', 'B'], ['CNCAN', 'Guangzhou', 'CAN', 'B'], ['CNTAO', 'Qingdao', 'TAO', 'B'], ['CNTSN', 'Tianjin', 'TSN', 'B'], ['CNXMN', 'Xiamen', 'XMN', 'B'], ['CNDLC', 'Dalian', 'DLC', 'B'], ['CNWUH', 'Wuhan', 'WUH', 'A'],
  ['CNYIW', 'Yiwu', null, 'A'], ['CNCTU', 'Chengdu', 'CTU', 'A'], ['CNBJS', 'Beijing', 'PEK', 'A'], ['HKHKG', 'Hong Kong', 'HKG', 'B'], ['TWKHH', 'Kaohsiung', 'KHH', 'B'], ['TWTPE', 'Taipei', 'TPE', 'A'], ['KRPUS', 'Busan', 'PUS', 'B'], ['KRICN', 'Incheon', 'ICN', 'B'],
  ['JPYOK', 'Yokohama', null, 'S'], ['JPTYO', 'Tokyo', 'NRT', 'B'], ['JPOSA', 'Osaka', 'KIX', 'B'], ['JPNGO', 'Nagoya', 'NGO', 'B'], ['SGSIN', 'Singapore', 'SIN', 'B'], ['MYPKG', 'Port Klang', null, 'S'], ['MYTPP', 'Tanjung Pelepas', null, 'S'], ['MYKUL', 'Kuala Lumpur', 'KUL', 'A'], ['MYPEN', 'Penang', 'PEN', 'B'],
  ['VNSGN', 'Ho Chi Minh City', 'SGN', 'B'], ['VNHPH', 'Haiphong', 'HPH', 'B'], ['VNHAN', 'Hanoi', 'HAN', 'A'], ['THLCH', 'Laem Chabang', null, 'S'], ['THBKK', 'Bangkok', 'BKK', 'B'], ['IDJKT', 'Jakarta', 'CGK', 'B'], ['IDSUB', 'Surabaya', 'SUB', 'B'], ['PHMNL', 'Manila', 'MNL', 'B'], ['KHPNH', 'Phnom Penh', 'PNH', 'A'], ['MMRGN', 'Yangon', 'RGN', 'B'],
  // Europe
  ['NLRTM', 'Rotterdam', 'RTM', 'B'], ['NLAMS', 'Amsterdam', 'AMS', 'B'], ['DEHAM', 'Hamburg', 'HAM', 'B'], ['DEFRA', 'Frankfurt', 'FRA', 'A'], ['DEBRV', 'Bremerhaven', null, 'S'], ['DEMUC', 'Munich', 'MUC', 'A'], ['BEANR', 'Antwerp', 'ANR', 'B'], ['BEBRU', 'Brussels', 'BRU', 'A'], ['FRLEH', 'Le Havre', null, 'S'], ['FRPAR', 'Paris', 'CDG', 'A'], ['FRMRS', 'Marseille', 'MRS', 'B'],
  ['GBFXT', 'Felixstowe', null, 'S'], ['GBSOU', 'Southampton', 'SOU', 'B'], ['GBLON', 'London', 'LHR', 'A'], ['GBLGP', 'London Gateway', null, 'S'], ['GBMAN', 'Manchester', 'MAN', 'A'], ['ITGOA', 'Genoa', 'GOA', 'B'], ['ITMIL', 'Milan', 'MXP', 'A'], ['ITLSP', 'La Spezia', null, 'S'], ['ESBCN', 'Barcelona', 'BCN', 'B'], ['ESVLC', 'Valencia', 'VLC', 'B'], ['ESMAD', 'Madrid', 'MAD', 'A'],
  ['GRPIR', 'Piraeus', null, 'S'], ['PTLIS', 'Lisbon', 'LIS', 'B'], ['PLGDN', 'Gdansk', 'GDN', 'B'], ['SEGOT', 'Gothenburg', 'GOT', 'B'], ['DKCPH', 'Copenhagen', 'CPH', 'B'], ['RULED', 'St Petersburg', 'LED', 'B'], ['UAODS', 'Odessa', 'ODS', 'B'], ['ATVIE', 'Vienna', 'VIE', 'A'], ['CHZRH', 'Zurich', 'ZRH', 'A'],
  // Americas and Oceania
  ['USNYC', 'New York', 'JFK', 'B'], ['USLAX', 'Los Angeles', 'LAX', 'B'], ['USLGB', 'Long Beach', null, 'S'], ['USHOU', 'Houston', 'IAH', 'B'], ['USSAV', 'Savannah', 'SAV', 'B'], ['USMIA', 'Miami', 'MIA', 'B'], ['USCHI', 'Chicago', 'ORD', 'A'], ['USORF', 'Norfolk', null, 'S'], ['USSEA', 'Seattle', 'SEA', 'B'], ['USATL', 'Atlanta', 'ATL', 'A'],
  ['CAVAN', 'Vancouver', 'YVR', 'B'], ['CAMTR', 'Montreal', 'YUL', 'B'], ['CATOR', 'Toronto', 'YYZ', 'A'], ['MXZLO', 'Manzanillo', null, 'S'], ['MXMEX', 'Mexico City', 'MEX', 'A'], ['BRSSZ', 'Santos', null, 'S'], ['BRGRU', 'Sao Paulo', 'GRU', 'A'], ['ARBUE', 'Buenos Aires', 'EZE', 'B'], ['CLVAP', 'Valparaiso', null, 'S'],
  ['AUSYD', 'Sydney', 'SYD', 'B'], ['AUMEL', 'Melbourne', 'MEL', 'B'], ['AUBNE', 'Brisbane', 'BNE', 'B'], ['NZAKL', 'Auckland', 'AKL', 'B'],
];
const ROWS: PortRow[] = P.map(([code, name, iata, k]) => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions: k === 'S' ? '1-------' : k === 'A' ? '---4----' : '1--4----', iata, source: 'harness' }));
export const HARNESS_PLACES = ROWS;
/** The resolver the harness gives the sorter: the list above, with the company's home country set (the company the fixtures describe is in the Gulf: only a name several places answer to uses it). */
export const harnessResolver = (homeCountry = 'AE'): PortResolver => new PortResolver(ROWS).withHome(homeCountry);
