export interface IndiaRegion {
  name: string;
  type: 'State' | 'Union Territory';
  cities: string[];
}

export const INDIA_LOCATIONS: IndiaRegion[] = [
  { name: 'Andhra Pradesh', type: 'State', cities: ['Visakhapatnam', 'Vijayawada', 'Guntur', 'Tirupati', 'Kakinada', 'Nellore', 'Rajahmundry', 'Kurnool'] },
  { name: 'Arunachal Pradesh', type: 'State', cities: ['Itanagar', 'Naharlagun', 'Pasighat', 'Tawang'] },
  { name: 'Assam', type: 'State', cities: ['Guwahati', 'Silchar', 'Dibrugarh', 'Jorhat', 'Tezpur'] },
  { name: 'Bihar', type: 'State', cities: ['Patna', 'Gaya', 'Bhagalpur', 'Muzaffarpur', 'Darbhanga'] },
  { name: 'Chhattisgarh', type: 'State', cities: ['Raipur', 'Bhilai', 'Bilaspur', 'Korba', 'Durg'] },
  { name: 'Goa', type: 'State', cities: ['Panaji', 'Margao', 'Vasco da Gama', 'Mapusa', 'Ponda'] },
  { name: 'Gujarat', type: 'State', cities: ['Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Gandhinagar', 'Bhavnagar', 'Jamnagar'] },
  { name: 'Haryana', type: 'State', cities: ['Gurugram', 'Faridabad', 'Panipat', 'Ambala', 'Karnal', 'Hisar', 'Rohtak', 'Panchkula'] },
  { name: 'Himachal Pradesh', type: 'State', cities: ['Shimla', 'Dharamshala', 'Solan', 'Mandi', 'Kullu', 'Baddi'] },
  { name: 'Jharkhand', type: 'State', cities: ['Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro Steel City', 'Hazaribagh'] },
  { name: 'Karnataka', type: 'State', cities: ['Bengaluru', 'Mysuru', 'Mangaluru', 'Hubballi-Dharwad', 'Belagavi', 'Kalaburagi', 'Udupi', 'Manipal'] },
  { name: 'Kerala', type: 'State', cities: ['Kochi', 'Thiruvananthapuram', 'Kozhikode', 'Thrissur', 'Kollam', 'Kannur', 'Kottayam'] },
  { name: 'Madhya Pradesh', type: 'State', cities: ['Indore', 'Bhopal', 'Jabalpur', 'Gwalior', 'Ujjain', 'Sagar'] },
  { name: 'Maharashtra', type: 'State', cities: ['Mumbai', 'Pune', 'Nagpur', 'Nashik', 'Thane', 'Navi Mumbai', 'Chhatrapati Sambhajinagar', 'Kolhapur', 'Solapur'] },
  { name: 'Manipur', type: 'State', cities: ['Imphal', 'Thoubal', 'Bishnupur'] },
  { name: 'Meghalaya', type: 'State', cities: ['Shillong', 'Tura', 'Jowai'] },
  { name: 'Mizoram', type: 'State', cities: ['Aizawl', 'Lunglei', 'Champhai'] },
  { name: 'Nagaland', type: 'State', cities: ['Kohima', 'Dimapur', 'Mokokchung'] },
  { name: 'Odisha', type: 'State', cities: ['Bhubaneswar', 'Cuttack', 'Rourkela', 'Sambalpur', 'Berhampur', 'Puri'] },
  { name: 'Punjab', type: 'State', cities: ['Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Mohali', 'Bathinda'] },
  { name: 'Rajasthan', type: 'State', cities: ['Jaipur', 'Jodhpur', 'Udaipur', 'Kota', 'Ajmer', 'Bikaner'] },
  { name: 'Sikkim', type: 'State', cities: ['Gangtok', 'Namchi', 'Gyalshing'] },
  { name: 'Tamil Nadu', type: 'State', cities: ['Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem', 'Vellore', 'Hosur', 'Tirunelveli'] },
  { name: 'Telangana', type: 'State', cities: ['Hyderabad', 'Warangal', 'Nizamabad', 'Karimnagar', 'Khammam'] },
  { name: 'Tripura', type: 'State', cities: ['Agartala', 'Udaipur', 'Dharmanagar'] },
  { name: 'Uttar Pradesh', type: 'State', cities: ['Noida', 'Greater Noida', 'Lucknow', 'Ghaziabad', 'Kanpur', 'Varanasi', 'Agra', 'Prayagraj', 'Meerut'] },
  { name: 'Uttarakhand', type: 'State', cities: ['Dehradun', 'Haridwar', 'Roorkee', 'Haldwani', 'Rishikesh'] },
  { name: 'West Bengal', type: 'State', cities: ['Kolkata', 'Howrah', 'Siliguri', 'Durgapur', 'Asansol', 'Kharagpur'] },
  { name: 'Andaman and Nicobar Islands', type: 'Union Territory', cities: ['Port Blair', 'Car Nicobar'] },
  { name: 'Chandigarh', type: 'Union Territory', cities: ['Chandigarh'] },
  { name: 'Dadra and Nagar Haveli and Daman and Diu', type: 'Union Territory', cities: ['Daman', 'Diu', 'Silvassa'] },
  { name: 'Delhi', type: 'Union Territory', cities: ['New Delhi', 'Delhi', 'Dwarka', 'Rohini', 'Saket'] },
  { name: 'Jammu and Kashmir', type: 'Union Territory', cities: ['Srinagar', 'Jammu', 'Anantnag', 'Baramulla'] },
  { name: 'Ladakh', type: 'Union Territory', cities: ['Leh', 'Kargil'] },
  { name: 'Lakshadweep', type: 'Union Territory', cities: ['Kavaratti', 'Agatti'] },
  { name: 'Puducherry', type: 'Union Territory', cities: ['Puducherry', 'Karaikal', 'Mahe', 'Yanam'] },
];

export function parseIndianLocation(locationStr?: string | null): { state: string; city: string } {
  if (!locationStr) return { state: '', city: '' };
  const parts = locationStr.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const cityCandidate = parts[0].toLowerCase();
    const stateCandidate = parts[1].toLowerCase();
    const region = INDIA_LOCATIONS.find((r) => r.name.toLowerCase() === stateCandidate);
    if (region) {
      const city = region.cities.find((c) => c.toLowerCase() === cityCandidate) || '';
      return { state: region.name, city };
    }
  }
  const single = parts[0]?.toLowerCase() || '';
  for (const region of INDIA_LOCATIONS) {
    const city = region.cities.find((c) => c.toLowerCase() === single);
    if (city) return { state: region.name, city };
  }
  return { state: '', city: '' };
}
