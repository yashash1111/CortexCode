'use client';

import React, { useMemo, useState } from 'react';
import { MapPin, Search } from 'lucide-react';
import { INDIA_LOCATIONS, parseIndianLocation } from '@/data/indiaLocations';

interface IndiaLocationSelectorProps {
  value: string;
  onChange: (formattedLocation: string, meta?: { state: string; city: string }) => void;
  label?: string;
}

export function IndiaLocationSelector({
  value,
  onChange,
  label = 'Location (India)',
}: IndiaLocationSelectorProps) {
  const parsed = useMemo(() => parseIndianLocation(value), [value]);
  const selectedState = parsed.state;
  const selectedCity = parsed.city;
  const [query, setQuery] = useState('');

  const activeRegion = useMemo(
    () => INDIA_LOCATIONS.find((r) => r.name === selectedState) || null,
    [selectedState]
  );

  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const results: Array<{ city: string; state: string }> = [];
    for (const region of INDIA_LOCATIONS) {
      if (region.name.toLowerCase().includes(q)) {
        for (const city of region.cities) {
          results.push({ city, state: region.name });
          if (results.length >= 12) return results;
        }
      } else {
        for (const city of region.cities) {
          if (city.toLowerCase().includes(q)) {
            results.push({ city, state: region.name });
            if (results.length >= 12) return results;
          }
        }
      }
    }
    return results;
  }, [query]);

  const handleStateChange = (nextState: string) => {
    const region = INDIA_LOCATIONS.find((r) => r.name === nextState);
    const firstCity = region?.cities[0] || '';
    if (nextState && firstCity) {
      onChange(`${firstCity}, ${nextState}, India`, { state: nextState, city: firstCity });
    } else {
      onChange('', { state: '', city: '' });
    }
  };

  const handleCityChange = (nextCity: string) => {
    if (selectedState && nextCity) {
      onChange(`${nextCity}, ${selectedState}, India`, { state: selectedState, city: nextCity });
    }
  };

  return (
    <div className="space-y-2 sm:col-span-2">
      <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
        <MapPin className="w-3.5 h-3.5 text-[#2563EB]" />
        <span>{label}</span>
      </label>

      {/* Quick Search across 28 States & 8 UTs */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Indian city or state (e.g., Bengaluru, Pune, Delhi, Kochi)..."
          className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] focus:outline-none focus:border-[#2563EB]"
        />
        {searchMatches.length > 0 && (
          <div className="absolute left-0 right-0 top-full mt-1 z-30 max-h-48 overflow-y-auto rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-xl p-1">
            {searchMatches.map((m) => (
              <button
                key={`${m.city}-${m.state}`}
                type="button"
                onClick={() => {
                  setQuery('');
                  onChange(`${m.city}, ${m.state}, India`, { state: m.state, city: m.city });
                }}
                className="w-full text-left px-3 py-1.5 rounded-lg text-xs hover:bg-[var(--bg-hover)] text-[var(--text-primary)] flex items-center justify-between cursor-pointer"
              >
                <span className="font-semibold">{m.city}</span>
                <span className="text-[11px] text-[var(--text-muted)]">{m.state}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Dependent State/UT and City Dropdowns */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <select
          aria-label="Indian State or Union Territory"
          value={selectedState}
          onChange={(e) => handleStateChange(e.target.value)}
          className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
        >
          <option value="">Select State / Union Territory</option>
          <optgroup label="States (28)">
            {INDIA_LOCATIONS.filter((r) => r.type === 'State').map((r) => (
              <option key={r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Union Territories (8)">
            {INDIA_LOCATIONS.filter((r) => r.type === 'Union Territory').map((r) => (
              <option key={r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </optgroup>
        </select>

        <select
          aria-label="Indian City"
          value={selectedCity}
          disabled={!activeRegion}
          onChange={(e) => handleCityChange(e.target.value)}
          className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB] disabled:opacity-50"
        >
          <option value="">{activeRegion ? 'Select City' : 'Select State/UT first'}</option>
          {(activeRegion?.cities || []).map((city) => (
            <option key={city} value={city}>
              {city}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
