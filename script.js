// Configuration
const CONFIG = {
    DEFAULT_LOCATION: [28.6139, 77.2090], // New Delhi
    DEFAULT_ZOOM: 14,
    SEARCH_RADIUS: 5000, // 5km
    OVERPASS_URL: "https://overpass-api.de/api/interpreter",
    PHOTON_URL: "https://photon.komoot.io/api/",
    TAGS: {
        hospital: 'nwr["amenity"="hospital"]',
        restaurant: 'nwr["amenity"="restaurant"]',
        fuel: 'nwr["amenity"="fuel"]',
        pharmacy: 'nwr["amenity"="pharmacy"]',
        shop: 'nwr["shop"]',
        atm: 'nwr["amenity"="atm"]'
    }
};

// State
let map;
let userMarker;
let poiMarkers = L.layerGroup();
let currentUserCoords = null;
let currentCategory = 'hospital';

// DOM Elements
const locateBtn = document.getElementById('locate-me');
const categoryBtns = document.querySelectorAll('.category-btn');
const resultsList = document.getElementById('results-list');
const resultsCount = document.getElementById('results-count');
const loader = document.getElementById('loader');
const addressInput = document.getElementById('address-input');
const searchBtn = document.getElementById('search-btn');
const searchResults = document.getElementById('search-results');

// Initialize Map
function initMap() {
    map = L.map('map', {
        zoomControl: false
    }).setView(CONFIG.DEFAULT_LOCATION, CONFIG.DEFAULT_ZOOM);

    // SWITCHED TO GOOGLE SATELLITE (Most reliable worldwide coverage)
    L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
        attribution: '&copy; Google Maps',
        maxZoom: 22
    }).addTo(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    poiMarkers.addTo(map);

    autoLocate();
}

// Geolocation
function autoLocate() {
    if (!navigator.geolocation) {
        alert("Geolocation is not supported by your browser");
        return;
    }

    showLoader();
    navigator.geolocation.getCurrentPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            currentUserCoords = [latitude, longitude];
            updateMarkerAndCenter();
            fetchNearbyServices();
        },
        (error) => {
            hideLoader();
            console.error("Error getting location:", error);
            currentUserCoords = CONFIG.DEFAULT_LOCATION;
            updateMarkerAndCenter();
            fetchNearbyServices();
        },
        { enableHighAccuracy: true }
    );
}

function updateMarkerAndCenter(fly = true) {
    if (userMarker) map.removeLayer(userMarker);

    const userIcon = L.divIcon({
        className: 'user-location-marker',
        html: '<div class="pulse"></div>',
        iconSize: [20, 20]
    });

    userMarker = L.marker(currentUserCoords, { icon: userIcon }).addTo(map);
    if (fly) map.flyTo(currentUserCoords, CONFIG.DEFAULT_ZOOM);
}

// Search Logic (Photon API)
async function searchAddress() {
    const query = addressInput.value.trim();
    if (query.length < 2) {
        searchResults.classList.add('hidden');
        return;
    }

    const icon = searchBtn.querySelector('i');
    icon.className = 'fas fa-spinner fa-spin';

    try {
        const response = await fetch(`${CONFIG.PHOTON_URL}?q=${encodeURIComponent(query)}&limit=8`);
        const data = await response.json();
        showSearchDropdown(data.features);
    } catch (error) {
        console.error("Search error:", error);
    } finally {
        icon.className = 'fas fa-search';
    }
}

function showSearchDropdown(features) {
    searchResults.innerHTML = '';
    if (features.length === 0) {
        searchResults.classList.add('hidden');
        return;
    }

    features.forEach(feature => {
        const name = feature.properties.name || '';
        const city = feature.properties.city || '';
        const country = feature.properties.country || '';
        const label = `${name}${name && city ? ', ' : ''}${city}${city && country ? ', ' : ''}${country}`;
        
        const div = document.createElement('div');
        div.className = 'dropdown-item';
        div.textContent = label;
        div.onclick = () => {
            const [lon, lat] = feature.geometry.coordinates;
            currentUserCoords = [lat, lon];
            updateMarkerAndCenter();
            fetchNearbyServices();
            searchResults.classList.add('hidden');
            addressInput.value = label;
        };
        searchResults.appendChild(div);
    });
    searchResults.classList.remove('hidden');
}

// Fetch Services (Overpass API)
async function fetchNearbyServices() {
    if (!currentUserCoords) return;

    showLoader();
    const [lat, lon] = currentUserCoords;
    const tag = CONFIG.TAGS[currentCategory];
    
    // Corrected Query syntax with ${lon}
    const query = `
        [out:json][timeout:25];
        (
          ${tag}(around:${CONFIG.SEARCH_RADIUS},${lat},${lon});
        );
        out center;
    `;

    try {
        const response = await fetch(CONFIG.OVERPASS_URL, {
            method: 'POST',
            body: `data=${encodeURIComponent(query)}`
        });

        if (!response.ok) throw new Error('Network response was not ok');
        
        const data = await response.json();
        renderResults(data.elements);
    } catch (error) {
        console.error("Error fetching data:", error);
        resultsList.innerHTML = `<p class="error">Data fetch failed. Please try again.</p>`;
    } finally {
        hideLoader();
    }
}

function renderResults(elements) {
    poiMarkers.clearLayers();
    resultsList.innerHTML = '';
    resultsCount.textContent = `${elements.length} found`;

    if (elements.length === 0) {
        resultsList.innerHTML = `<div class="placeholder"><p>No results found within 5km.</p></div>`;
        return;
    }

    elements.forEach((element, index) => {
        const lat = element.lat || (element.center ? element.center.lat : null);
        const lon = element.lon || (element.center ? element.center.lon : null);
        if (!lat || !lon) return;

        const name = element.tags.name || `Unnamed ${currentCategory}`;
        const addrTags = [
            element.tags['addr:housenumber'],
            element.tags['addr:street'],
            element.tags['addr:suburb'],
            element.tags['addr:neighbourhood'], // Added
            element.tags['addr:place'], // Added
            element.tags['addr:city']
        ].filter(Boolean);
        
        let address = addrTags.length > 0 ? addrTags.join(', ') : '';
        
        // Final Fallback: If still empty, try to use high-level tags or generic area info
        if (!address) {
            address = element.tags['ref:address'] || 
                      element.tags['addr:full'] || 
                      (element.tags['operator'] ? `Operated by ${element.tags['operator']}` : `Near your current search area`);
        }
        const distance = calculateDistance(currentUserCoords[0], currentUserCoords[1], lat, lon).toFixed(2);

        // RESTORED: Images with Fallback
        const imageUrl = `https://loremflickr.com/320/240/${currentCategory}?lock=${index}`;
        const fallbackIcon = 'https://via.placeholder.com/320x240?text=No+Image';

        const poiIcon = L.divIcon({
            className: 'poi-marker',
            html: `<div style="background-color: var(--primary); width: 12px; height: 12px; border: 2px solid white; border-radius: 50%; box-shadow: 0 0 8px white;"></div>`,
            iconSize: [12, 12]
        });

        // POPUP WITH IMAGE
        const marker = L.marker([lat, lon], { icon: poiIcon })
            .bindTooltip(name, { permanent: true, direction: 'top', offset: [0, -8], opacity: 0.9 })
            .bindPopup(`
                <div class="popup-content" style="min-width: 200px;">
                    <img src="${imageUrl}" onerror="this.src='${fallbackIcon}'" style="width: 100%; border-radius: 8px; margin-bottom: 8px;">
                    <strong>${name}</strong><br>
                    <small>${address}</small><br>
                    ${element.tags.phone ? `<span><i class="fas fa-phone"></i> ${element.tags.phone}</span><br>` : ''}
                    <span style="color: var(--primary); font-weight: 600;">${distance} km away</span>
                </div>
            `);
        poiMarkers.addLayer(marker);

        // LIST ITEM WITH IMAGE
        const item = document.createElement('div');
        item.className = 'result-item';
        item.style.display = 'flex';
        item.style.gap = '10px';
        item.style.alignItems = 'center';
        item.innerHTML = `
            <img src="${imageUrl}" onerror="this.src='${fallbackIcon}'" style="width: 70px; height: 70px; border-radius: 8px; object-fit: cover;">
            <div style="flex: 1;">
                <h4 style="margin: 0; font-size: 0.9rem;">${name}</h4>
                <p style="margin: 2px 0; font-size: 0.75rem; color: #666;">${address}</p>
                <p style="margin: 0; font-size: 0.75rem; color: var(--primary); font-weight: 600;">${distance} km</p>
            </div>
        `;
        item.onclick = () => { map.flyTo([lat, lon], 17); marker.openPopup(); };
        resultsList.appendChild(item);
    });
}

function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; 
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Listeners
locateBtn.onclick = autoLocate;

categoryBtns.forEach(btn => {
    btn.onclick = () => {
        categoryBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentCategory = btn.dataset.category;
        fetchNearbyServices();
    };
});

addressInput.oninput = debounce(searchAddress, 400);
addressInput.onkeydown = (e) => {
    if (e.key === 'Enter') {
        const firstResult = searchResults.querySelector('.dropdown-item');
        if (firstResult) firstResult.click(); else searchAddress();
    }
};
searchBtn.onclick = () => {
    const firstResult = searchResults.querySelector('.dropdown-item');
    if (firstResult && !searchResults.classList.contains('hidden')) firstResult.click(); else searchAddress();
};

document.addEventListener('click', (e) => {
    if (!addressInput.contains(e.target) && !searchResults.contains(e.target)) searchResults.classList.add('hidden');
});

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => { clearTimeout(timeout); func(...args); };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}
function showLoader() { loader.classList.remove('hidden'); }
function hideLoader() { loader.classList.add('hidden'); }
window.onload = initMap;
