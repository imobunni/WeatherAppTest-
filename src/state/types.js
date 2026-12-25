/**
 * Canonical JSDoc type contracts shared across all modules (M1–M5).
 * Pure type-only ES module compatible with both DOM and WebWorker tsconfigs.
 */

/**
 * @typedef {'imperial' | 'metric'} UnitSystem
 * @typedef {'dark' | 'light'} ThemeMode
 * @typedef {'dark' | 'light' | 'satellite'} BasemapStyle
 * @typedef {'REF' | 'VEL' | 'RHO' | 'ZDR'} RadarProduct
 *
 * @typedef {Object} WeatherLocation
 * @property {string} name
 * @property {string} [admin1]
 * @property {string} [country]
 * @property {string} [countryCode]
 * @property {number} lat
 * @property {number} lon
 * @property {string} [timezone]
 * @property {number} [elevation]
 * @property {string} [featureCode]
 * @property {number} [id]
 * @property {number} [population]
 *
 * @typedef {Object} NexradStation
 * @property {string} id
 * @property {string} name
 * @property {string} state
 * @property {string} county
 * @property {number} lat
 * @property {number} lon
 * @property {number} elevM
 * @property {'WSR-88D' | 'TDWR'} type
 * @property {'CONUS' | 'AK' | 'HI' | 'PR' | 'GU'} region
 *
 * @typedef {Object} NexradStationWithDistance
 * @property {NexradStation} station
 * @property {number} distanceKm
 * @property {number} bearingDeg
 * @property {string} cardinal
 *
 * @typedef {Object} S3ScanEntry
 * @property {string} key
 * @property {string} url
 * @property {string} icao
 * @property {number} size
 * @property {string} lastModifiedIso
 * @property {number} scanTimeMs
 *
 * @typedef {Object} ElevationOption
 * @property {number} elevationNumber
 * @property {number} angleDeg
 * @property {string} label
 * @property {RadarProduct[]} products
 *
 * @typedef {Object} RasterizedSweep
 * @property {string} volumeKey
 * @property {string} icao
 * @property {RadarProduct} product
 * @property {number} elevationNumber
 * @property {number} elevationAngleDeg
 * @property {number} vcp
 * @property {number} scanTimeMs
 * @property {number} width
 * @property {number} height
 * @property {Uint8ClampedArray} rgba
 * @property {[[number, number], [number, number]]} bounds
 * @property {ElevationOption[]} availableElevations
 * @property {RadarProduct[]} availableProducts
 * @property {number} maxRangeKm
 * @property {number} radialCount
 *
 * @typedef {'clear' | 'cloudy' | 'fog' | 'drizzle' | 'freezing' | 'rain' | 'snow' | 'showers' | 'snow-showers' | 'storm' | 'unknown'} WmoCategory
 *
 * @typedef {Object} WmoInfo
 * @property {number} code
 * @property {string} label
 * @property {WmoCategory} category
 * @property {0 | 1 | 2 | 3 | 4 | 5} severity
 * @property {string} iconKey
 * @property {string} washToken
 *
 * @typedef {'rising' | 'steady' | 'falling'} PressureTrendDirection
 *
 * @typedef {Object} PressureTrend
 * @property {number | null} deltaHpa
 * @property {PressureTrendDirection} direction
 *
 * @typedef {Object} CurrentWeather
 * @property {string} time
 * @property {number} interval
 * @property {number | null} temperatureC
 * @property {number | null} relativeHumidity
 * @property {number | null} apparentTemperatureC
 * @property {boolean} isDay
 * @property {number | null} precipitationMm
 * @property {number | null} rainMm
 * @property {number | null} showersMm
 * @property {number | null} snowfallCm
 * @property {number} weatherCode
 * @property {number | null} cloudCover
 * @property {number | null} pressureMslHpa
 * @property {number | null} surfacePressureHpa
 * @property {number | null} windSpeedKmh
 * @property {number | null} windDirectionDeg
 * @property {number | null} windGustsKmh
 * @property {number | null} dewPointC
 * @property {number | null} visibilityM
 * @property {number | null} uvIndex
 * @property {number | null} precipitationProbability
 *
 * @typedef {Object} HourlyForecastData
 * @property {string[]} time
 * @property {Array<number | null>} temperatureC
 * @property {Array<number | null>} apparentTemperatureC
 * @property {Array<number | null>} relativeHumidity
 * @property {Array<number | null>} dewPointC
 * @property {Array<number | null>} precipitationProbability
 * @property {Array<number | null>} precipitationMm
 * @property {Array<number | null>} weatherCode
 * @property {Array<number | null>} windSpeedKmh
 * @property {Array<number | null>} windDirectionDeg
 * @property {Array<number | null>} windGustsKmh
 * @property {Array<number | null>} visibilityM
 * @property {Array<number | null>} uvIndex
 * @property {Array<number | null>} cloudCover
 * @property {Array<number | null>} pressureMslHpa
 * @property {boolean[]} isDay
 *
 * @typedef {Object} DailyForecastData
 * @property {string[]} time
 * @property {Array<number | null>} weatherCode
 * @property {Array<number | null>} temperatureMaxC
 * @property {Array<number | null>} temperatureMinC
 * @property {Array<number | null>} apparentTemperatureMaxC
 * @property {Array<number | null>} apparentTemperatureMinC
 * @property {string[]} sunrise
 * @property {string[]} sunset
 * @property {Array<number | null>} daylightDurationS
 * @property {Array<number | null>} uvIndexMax
 * @property {Array<number | null>} precipitationSumMm
 * @property {Array<number | null>} precipitationProbabilityMax
 * @property {Array<number | null>} windSpeedMaxKmh
 * @property {Array<number | null>} windGustsMaxKmh
 * @property {Array<number | null>} windDirectionDominantDeg
 *
 * @typedef {Object} WeatherForecastPayload
 * @property {number} latitude
 * @property {number} longitude
 * @property {number} elevation
 * @property {string} timezone
 * @property {number} utcOffsetSeconds
 * @property {CurrentWeather} current
 * @property {HourlyForecastData} hourly
 * @property {DailyForecastData} daily
 * @property {PressureTrend} pressureTrend3h
 * @property {number} fetchedAtMs
 *
 * @typedef {'Good' | 'Moderate' | 'Unhealthy for Sensitive Groups' | 'Unhealthy' | 'Very Unhealthy' | 'Hazardous' | 'Unknown'} AirQualityCategory
 *
 * @typedef {Object} AirQualityPollutantMap
 * @property {number | null} pm25
 * @property {number | null} pm10
 * @property {number | null} ozone
 * @property {number | null} no2
 * @property {number | null} so2
 * @property {number | null} co
 *
 * @typedef {Object} DominantPollutant
 * @property {'pm25' | 'pm10' | 'ozone' | 'no2' | 'so2' | 'co'} key
 * @property {string} label
 * @property {number} subIndex
 *
 * @typedef {Object} AirQualityHourlyData
 * @property {string[]} time
 * @property {Array<number | null>} usAqi
 * @property {Array<number | null>} pm25
 * @property {Array<number | null>} ozone
 * @property {Array<number | null>} uvIndex
 *
 * @typedef {Object} AirQualityPayload
 * @property {number | null} usAqi
 * @property {AirQualityCategory} category
 * @property {DominantPollutant | null} dominantPollutant
 * @property {AirQualityPollutantMap} subIndices
 * @property {AirQualityPollutantMap} pollutants
 * @property {number | null} uvIndex
 * @property {AirQualityHourlyData} hourly
 * @property {string} timezone
 * @property {number} utcOffsetSeconds
 * @property {number} fetchedAtMs
 *
 * @typedef {Object} BatchCurrentWeatherItem
 * @property {number | null} temperatureC
 * @property {number} weatherCode
 * @property {boolean} isDay
 *
 * @typedef {Object} PersistedPrefs
 * @property {UnitSystem} units
 * @property {ThemeMode} theme
 * @property {BasemapStyle} basemap
 * @property {number} opacity
 * @property {boolean} rangeRings
 * @property {boolean} autoSync
 * @property {boolean} clearAir
 * @property {WeatherLocation[]} favorites
 * @property {WeatherLocation | null} lastLocation
 *
 * @typedef {Object} HashState
 * @property {string} [site]
 * @property {number} [lat]
 * @property {number} [lon]
 * @property {string} [name]
 * @property {UnitSystem} [units]
 * @property {RadarProduct} [prod]
 *
 * @typedef {Object} AppState
 * @property {WeatherLocation} location
 * @property {UnitSystem} units
 * @property {ThemeMode} theme
 * @property {BasemapStyle} basemap
 * @property {string} radarSiteId
 * @property {RadarProduct} radarProduct
 * @property {number | null} radarElevationNumber
 * @property {number} radarOpacity
 * @property {boolean} rangeRings
 * @property {boolean} clearAir
 * @property {boolean} autoSync
 * @property {boolean} autoRefresh
 * @property {string[]} recentSiteIds
 * @property {WeatherLocation[]} favorites
 * @property {WeatherForecastPayload | null} forecast
 * @property {boolean} forecastLoading
 * @property {string | null} forecastError
 * @property {AirQualityPayload | null} airQuality
 * @property {boolean} airQualityLoading
 * @property {string | null} airQualityError
 * @property {boolean} radarLoading
 * @property {string | null} radarError
 * @property {boolean} isOffline
 *
 * @typedef {Object} GeolocationCoords
 * @property {number} lat
 * @property {number} lon
 * @property {number} accuracyM
 */

export {};
