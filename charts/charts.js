if(typeof /** @type {any} */ (globalThis).echarts === 'undefined') {
    throw new Error("Module initialization failed: 'echarts' is not loaded on the global scope.");
}
/** @type {any} */
const echarts = /** @type {any} */ (globalThis).echarts;

/** @import { Event } from './utils.js' */

/**
 * @typedef {Object} WREntry
 * @property {Record<string, [w: number, l:number]>} match
 * @property {Record<string, [w: number, l:number]>} game
 **/

/**
 * @typedef {Object} WRData
 * @property {string} subarchetype
 * @property {Event[]} events
 * @property {Record<string, WREntry>} entries
 */

/** @typedef {'match' | 'game'} ModeStr */

import * as Utils from './utils.js';

/* ======================================================================
 *  Shared helpers
 * ==================================================================== */

function getTodayString() {
    return Utils.dateToString(new Date());
};

/**
 * @type {(
 *     chartDom: HTMLDivElement,
 *     title: string,
 *     message: string
 * ) => void}
 */
function renderPlaceholder(chartDom, title, message) {
    const card = document.createElement('div');
    card.classList.add('mtg-chart-card');
    const heading = document.createElement('h3');
    heading.textContent = title;
    card.appendChild(heading);
    card.insertAdjacentHTML("beforeend", `
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none"
             stroke="#268bd2" stroke-width="2" stroke-linecap="round"
             stroke-linejoin="round" style="margin-bottom:12px; opacity:0.8;">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
        </svg>
    `);
    const content = document.createElement('span');
    content.textContent = message;
    card.append(content);
    chartDom.appendChild(card);
}

/* ======================================================================
 *  CHART: Win-rate
 * ==================================================================== */
/**
 * Gaussian-kernel weighted Beta estimate of the win rate at every day.
 * `data` is [[date, [wins, losses]], ...] sorted by date.
 * Returns rows of [timestamp, winRate, lower, upper, effectiveN].
 */



/**
 * @param {string} name
 * @param {string} opp
 * @param {number} t0
 * @param {[string, [number, number]][]} data - All data points, time (t) sorted
 * @param {Event[]} events - All events
 * @param {number} d - Receptive field in days
 * @param {number} estimateT - Threshold of minimum data before dropping
 * @param {number} ci - Confidence Interval quantile ((0.5, 1])
 * @param {number} gamma - Event discount
 * @param {number} k - prior
 * @returns {(number | string)[][]}
 */
function betaEstimate(
    name, opp, t0, data, events, d=Utils.DEFAULT_D, estimateT=0, ci=0.9,
    gamma=0.3, k=3
) {
    const pts = data.map(([date, [w, l]]) => ({ t: Date.parse(date), w, l }));
    const avgWR = Utils.sum(pts.map(p => p.w))
                / Utils.sum(pts.map(p => p.w + p.l));
    const a0 = avgWR * k, b0 = (1 - avgWR) * k;
    const sigma = d * Utils.MS2DAY;
    const reach = Utils.KERNEL_CUTOFF * sigma;
    const eventTimes = events.filter(e => Utils.eventMatters(e, [name, opp]))
                             .map(e => Date.parse(e.date));

    const rows = [];
    let first = 0, row;
    for(let t = t0; t <= pts[pts.length - 1].t - Utils.MS2DAY; t += Utils.MS2DAY * 7) {
        ({ first, row } = Utils.betaEstimateAt(
            t, pts, eventTimes, reach, sigma, a0, b0, first, estimateT, ci,
            gamma, k
        ));
        rows.push(row);
    }
    ({ first, row } = Utils.betaEstimateAt(
        pts[pts.length - 1].t, pts, eventTimes, reach, sigma, a0, b0, first, estimateT, ci,
        gamma, k
    ));
    rows.push(row);
    return rows;
}

/**
 * @type {(series: (number | string)[], selected: boolean) => number}
 * Make the yaxis symmetric around 50%, with 1% snapped padding
 */
function yRange(series, selected) {
    if(selected !== undefined && !selected) return 0;
    const values = /** @type {number[]} */ (series.filter(
        x => typeof x === 'number' && !Number.isNaN(x)
    ));
    const min = Math.min(...values);
    const max = Math.max(...values);
    const dist = Math.max(0.5 - min, max - 0.5);
    const half = Math.min(0.5, Math.ceil(dist * 1.05 / 0.05) * 0.05);
    return half;
}

const HOVER_STYLES = {
    normal: { width: 3, lineOpacity: 1, area: 0.05, z: 2 },
    on:     { width: 6, lineOpacity: 1, area: 0.3, z: 3 },
    off:    { width: 1, lineOpacity: 0.3, area: 0.03, z: 2 },
};
const CI = 0.9;

/**
 * @param {WRData} data
 * @param {string[]} palette
 * @param {ModeStr} mode
 * @param {Record<string, boolean>} selected
 * @param {number} betaWindow
 * @param {number} estimateT
 * @returns {{
 *     range: number,
 *     series: Object[],
 *     names: string[],
 *     totals: Record<string, number>
 * }}
 */
function prepareSeries(
    data, palette, mode, selected, betaWindow=Utils.DEFAULT_D, estimateT=0
) {
    const series = [];
    const names = /** @type string[] */ ([]);
    const totals = /** @type Record<string, number> */ ({});
    const ranges = /** @type number[] */ ([]);
    const t0 = Math.min(...Object.values(data.entries).map(datum =>
        Math.min(...Object.keys(datum[mode]).map(t => Date.parse(t)))
    ));
    Object.entries(data.entries).slice(0, 9).forEach(([opp, datum], i) => {
        const entries = Object.entries(datum[mode]);
        const rows = betaEstimate(
            data.subarchetype,
            opp,
            t0,
            entries,
            data.events,
            betaWindow,
            estimateT,
            CI
        );
        const color = palette[i % palette.length];
        names.push(opp);
        totals[opp] = Utils.sum(entries.map(([, [w, l]]) => w + l));
        ranges.push(yRange(rows.map(r => r[1]), selected[opp]));
        series.push({
            id: `lo:${opp}`,
            type: 'line',
            name: `${opp}-lower`,
            data: rows.map(r => [r[0], r[2]]),
            lineStyle: { opacity: 0 },
            itemStyle: { color: 'transparent'},
            stack: `${opp}-confidence-band`,
            symbol: 'none',
            tooltip: { show: false },
        }, {
            id: `hi:${opp}`,
            type: 'line',
            name: `${opp}-upper`,
            data: rows.map(r => [
                r[0],
                (typeof r[2] === 'string' || typeof r[3] === 'string')
                    ? '-'
                    : r[3] - r[2]
            ]),
            lineStyle: { opacity: 0 },
            itemStyle: { color: 'transparent'},
            stack: `${opp}-confidence-band`,
            symbol: 'none',
            areaStyle: { color: color, opacity: HOVER_STYLES.normal.area },
            tooltip: { show: false },
        }, {
            id: `wr:${opp}`,
            type: 'line',
            name: opp,
            data: rows,
            triggerLineEvent: true,
            showSymbol: false,
            color: color,
            lineStyle: { width: HOVER_STYLES.normal.width },
            zlevel: HOVER_STYLES.normal.z
        });
    });

    const decks = [...names, data.subarchetype];
    const eventLines = data.events
        .filter(e => Utils.eventMatters(e, decks))
        .map(e => ({
            xAxis: Date.parse(e.date),
            label: { formatter: e.title }
        }))
    series.unshift({
        id: 'referenc-lines',
        type: 'line',
        data: [],
        silent: true,
        markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: { type: 'dashed', color: '#999999', },
            label: { rotate: -90, offset: [10, 0], align: 'left' },
            data: [{ yAxis: 0.5, label: { show: false }, }, ...eventLines],
        },
    })
    const range = Math.max(...ranges);
    return { series, names, totals, range };
}

const MAX_D = 60;
const MIN_D = 7;
/**
 * @type {(
 *     chartDom: HTMLDivElement,
 *     options: {
 *         mode: ModeStr,
 *         window: number,
 *         onMode: Function,
 *         onWindow: Function
 *     }
 * ) => HTMLDivElement}
 */
function makeWRControls(chartDom, { mode, window: win, onMode, onWindow }) {
    const bar = document.createElement('div');
    bar.className = 'mtg-controls';

    const seg = document.createElement('div');
    seg.className = 'mtg-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Count wins by');
    [
        ['match', 'Matches', '#268bd2'],
        ['game', 'Games', '#859900']
    ].forEach(([value, text, color]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = text;
        btn.style.setProperty('--c', color);
        btn.setAttribute('aria-pressed', String(value === mode));
        btn.addEventListener('click', () => {
            seg.querySelectorAll('button').forEach(
                b => { b.setAttribute('aria-pressed', String(b === btn)) }
            );
            onMode(value);
        });
        seg.appendChild(btn);
    });

    const label = document.createElement('label');
    label.className = 'mtg-slider';
    label.title =
        'Standard deviation of the Gaussian kernel that weights nearby matches';
    const caption = document.createElement('span');
    caption.textContent = 'Smoothing';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(MIN_D);
    input.max = String(MAX_D);
    input.step = String(1);
    input.value = String(win);
    const output = document.createElement('output');
    output.textContent = `${win} days`;
    input.addEventListener('input', () => {
        output.textContent = `${input.value} days`;
        onWindow(Number(input.value));
    });
    label.append(caption, input, output);

    bar.append(seg, label);
    if(chartDom.parentNode)
        chartDom.parentNode.insertBefore(bar, chartDom);
    else
        console.log(
            `Warning, controls couldn't be added. ChartDom didn't have any
             parent node`
        );
    return bar;
}


/**
 * @param {string} dataFile - URL to a JSON file
 * @param {HTMLDivElement} chartDom - The <div> element in which to make the
 *                                    chart
 * @param {number} enableT - Threshold amount of matches under which to disable
 *                           series by default
 * @param {number} estimateT - Threshold number of matches under which not to
 *                             draw estimated data point
 * @returns {void}
 */
export function makeWR(dataFile, chartDom, enableT=0, estimateT=0) {
    Utils.fetchJSON(dataFile).then(raw_data => {
        const dateFmt = new Intl.DateTimeFormat(
            'en-IE', // TODO
            {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC',
            }
        );
        if(raw_data.subarchetype === undefined) {
            console.log("JSON data missing 'subarchetype' field");
            return;
        }
        if(raw_data.events === undefined) {
            console.log("JSON data missing 'events' field");
            return;
        }
        if(raw_data.entries === undefined) {
            console.log("JSON data missing 'entries' field");
            return;
        }
        const data = /** @type {WRData} */ (raw_data);
        const title = `${data.subarchetype} - Win Rates`;
        /**
         * @type {{
         *     range: number,
         *     series: Object[],
         *     names: string[],
         *     totals: Record<string, number>
         * }}
         */
        var current;
        var currentMode = /** @type ModeStr */ ('match');
        var currentWindow = Utils.DEFAULT_D;
        var hovered = /** @type {string | null} */ (null);

        const selected = /** @type Record<string, boolean> */ ({});
        Object.entries(data.entries).slice(0, 9).forEach(([opp, datum]) => {
            if(
                Utils.sum(Object.entries(datum.match).map(([,[w, l]]) => w + l))
                < enableT
            ) {
                selected[opp] = false;
                selected[`${opp}-lower`] = false;
                selected[`${opp}-upper`] = false;
            }
        });

        const endDate = new Date();
        const startDate = new Date();
        startDate.setFullYear(endDate.getFullYear() - 1);

        const option = {
            useUTC: true,
            backgroundColor: 'transparent',
            title: {
                top: 10,
                left: 'center',
                textStyle: { fontSize: 18 },
                text: title,
            },
            xAxis: {
                type: 'time',
                min: 'dataMin',
                max: 'dataMax',
                axisLabel: { formatter: '{MMM} {yyyy}', hideOverlap: true },
            },
            yAxis: {
                type: 'value',
                axisLabel: { formatter: Utils.pct(0), hideOverlap: true },
            },
            grid: { bottom: 95 },
            dataZoom: [
                {
                    id: 'zoom-inside',
                    type: 'inside',
                    xAxisIndex: 0,
                    startValue: startDate.getTime(),
                    endValue: endDate.getTime(),
                    filterMode: 'none',
                    zoomOnMouseWheel: true,
                    moveOnMouseMove: true,
                    moveOnMouseWheel: false,
                    preventDefaultMouseMove: false
                },
                {
                    id: 'zoom-slider',
                    type: 'slider',
                    xAxisIndex: 0,
                    startValue: startDate.getTime(),
                    endValue: endDate.getTime(),
                    filterMode: 'none',
                    bottom: 40,
                    height: 22,
                    showDataShadow: false,
                    brushSelect: true,
                }
            ],
            tooltip: {
                trigger: 'axis',
                confine: true,
                formatter: (/** @type Record<string, any>[] */ params) => {
                    const rows = params
                        .filter(p => p.seriesId?.startsWith('wr:'))
                        .sort((a, b) => b.value[1] - a.value[1]);
                    if(!rows.length) return '';
                    const unit = `${currentMode}s`;
                    const cell = '1px 0 1px 10px;';

                    const date = document.createElement('div');
                    date.style.fontWeight = String(600);
                    date.style.marginBottom = '4px';
                    date.textContent = dateFmt.format(rows[0].value[0]);
                    const values = document.createElement('table');
                    values.style.borderCollapse = 'separate';
                    values.style.borderSpacing = '10px 0px';
                    rows.forEach(p => {
                        if(hovered && hovered !== p.seriesName)
                            return;
                        if(hovered && hovered === p.seriesName) {
                            const chartDom = myChart.getDom();
                            const tooltipDom = chartDom?.lastChild;
                            if(tooltipDom) {
                                if(!tooltipDom.id)
                                    tooltipDom.id = 'wr-chart-tooltip';
                                const sB = document.createElement('style');
                                sB.textContent = `#wr-chart-tooltip {
                                    border-color: ${p.color} !important;
                                }`;
                                date.appendChild(sB);
                            }
                        }
                        const [, wr, lo, hi, n, t_wr] = p.value;
                        const row = document.createElement('tr');
                        const d_name = document.createElement('td');
                        d_name.innerHTML = `${p.marker}${p.seriesName}`;
                        const d_wr = document.createElement('td');
                        d_wr.style.padding = cell;
                        d_wr.style.textAlign = 'right';
                        d_wr.style.fontFamily = 'monospace';
                        if(wr !== '-')
                            d_wr.innerHTML = `<b>${Utils.pct(1)(wr)}</b>`;
                        else
                            d_wr.innerHTML = `<b>${Utils.pct(1)(t_wr)}</b>`;
                        const d_ci = document.createElement('td');
                        d_ci.style.padding = cell;
                        d_ci.style.opacity = String(0.65);
                        d_ci.style.fontFamily = 'monospace';
                        if(wr !== '-')
                            d_ci.innerHTML =
                                `[${Utils.pct(1)(lo)}-${Utils.pct(1)(hi)}]`;
                        const d_n = document.createElement('td');
                        d_n.style.padding = cell;
                        d_n.style.opacity = String(0.65);
                        d_n.style.textAlign = 'right';
                        d_n.style.fontFamily = 'monospace';
                        d_n.innerHTML =
                            `n≈${Math.round(n).toString().padStart(3)}`;
                        row.appendChild(d_name);
                        row.appendChild(d_wr);
                        row.appendChild(d_ci);
                        row.appendChild(d_n);
                        values.appendChild(row);
                    });
                    const ci = document.createElement('div');
                    ci.style.opacity = String(0.55);
                    ci.style.fontSize = '11px';
                    ci.style.marginTop = '4px';
                    ci.textContent =
                        `${Utils.pct(0)(CI)} interval · n = weighted ${unit}
                         in the window`;
                    return [date, values, ci];
                }
            },
            legend: {
                type: 'scroll',
                width: '80%',
                textStyle: { lineHeight: 18 },
                bottom: 0,
                formatter: (/** @type string */ name) =>
                    current.totals[name] !== undefined
                        ? `${name} (${current.totals[name]})`
                        : name,
                triggerEvent: true,
                selected: selected
            },
            series: [],
        };

        const myChart = echarts.init(chartDom, 'dark');
        myChart.setOption(option);
        const palette = myChart.getOption().color;

        const cache = new Map();
        /**
         * @type {(
         *     mode: ModeStr, win: number, force?: boolean
         * ) => {
         *     range: number,
         *     series: Object[], names: string[], totals: Record<string, number>
         * }}
         */
        function getSeries(mode, win, force=false) {
            if(force) cache.clear();
            const key = `${mode}|${win}`;
            let hit = cache.get(key);
            if(hit)
                cache.delete(key);
            else {
                hit = prepareSeries(
                    data, palette, mode, selected, win, estimateT
                );
                if(cache.size >= 16)
                    cache.delete(cache.keys().next().value);
            }
            cache.set(key, hit);
            return hit;
        }

        current = getSeries(currentMode, currentWindow);
        if(current.names.length === 0) {
            myChart.dispose();
            renderPlaceholder(chartDom, title, 'Not enough data available');
            return;
        }

        function refresh(force = false) {
            current = getSeries(currentMode, currentWindow, force);
            hovered = null;
            myChart.setOption({
                tooltip: { show: true },
                yAxis: { min: 0.5 - current.range, max: 0.5 + current.range },
                series: current.series,
                legend: { data: current.names },
            }, { replaceMerge: ['series'] });
        }
        refresh();

        makeWRControls(chartDom, {
            mode: currentMode,
            window: currentWindow,
            onMode: (/** @type ModeStr */ mode) => {
                currentMode = mode;
                refresh();
            },
            onWindow: (() => {
                let frame = 0;
                return (/** @type number */ win) => {
                    currentWindow = win;
                    cancelAnimationFrame(frame);
                    frame = requestAnimationFrame(() => refresh());
                };
            })(),
        });

        /** @type {(opp: string | null) => void} */
        function styleHover(opp) {
            if(opp !== null && current.totals[opp] === undefined) return;
            if(opp === hovered) return;
            hovered = opp;
            myChart.setOption({
                series: current.names.flatMap(name => {
                    const s = HOVER_STYLES[
                        opp === null ? 'normal' : name === opp ? 'on' : 'off'
                    ];
                    return [
                        { id: `wr:${name}`, z: s.z, lineStyle: {
                            width: s.width,
                            opacity: s.lineOpacity,
                        } },
                        { id: `hi:${name}`, areaStyle: { opacity: s.area } },
                    ];
                }),
            });
            if(opp !== null) myChart.dispatchAction({ type: 'hideTip' });
        }

        myChart.on('legendselectchanged',
            (
                /**
                /* @type {{ name: string, selected: Record<string, boolean> }}
                 */
                params
            ) => {
                const state = params.selected[params.name];
                const type = state
                    ? 'legendSelect'
                    : 'legendUnSelect';
                myChart.dispatchAction({ type, name: `${params.name}-lower` });
                myChart.dispatchAction({ type, name: `${params.name}-upper` });
                selected[params.name] = state;
                selected[`${params.name}-lower`] = state;
                selected[`${params.name}-upper`] = state;
                if(!state && hovered === params.name)
                    styleHover(null);
                refresh(true); // TODO: a little less wasteful
                if(state)
                    styleHover(params.name);
            }
        );
        myChart.on('mouseover', { componentType: 'series', seriesType: 'line' },
            (/** @type {{ seriesName: string }} */ params) => {
                styleHover(params.seriesName);
            }
        );
        myChart.on('mouseout', { componentType: 'series', seriesType: 'line' },
            () => styleHover(null)
        );
        myChart.on('mouseover', { componentType: 'legend', },
            (/** @type {{ componentType: string,value: string }} */ params) => {
                if(params.componentType !== 'legend') return;
                styleHover(params.value);
            }
        );
        myChart.on('mouseout', { componentType: 'legend', },
            (/** @type {{ componentType: string }} */ params) => {
                if(params.componentType !== 'legend') return;
                styleHover(null);
            }
        );

        myChart.getZr().on('dblclick', () => {
            myChart.dispatchAction({
                type: 'dataZoom',
                start: 0,
                end: 100,
            });
        });

        function adapt() {
            const narrow = chartDom.clientWidth < 560;
            myChart.setOption({
                title: { textStyle: { fontSize: narrow ? 14 : 18 } },
                legend: { textStyle: { fontSize: narrow ? 11 : 12 } },
            });
        }
        new ResizeObserver(() => { myChart.resize(); adapt(); })
            .observe(chartDom);
        adapt();
    }).catch(err => {
        console.error(err);
        renderPlaceholder(chartDom, 'Win Rates', 'Could not load the data');
    });
}

/* ======================================================================
 *  CHART: Calendar
 * ==================================================================== */


/**
 * @param {string} dataFile - URL to a JSON file
 * @param {HTMLDivElement} chartDom - The <div> element in which to make the
 *                                    chart
 * @returns {void}
 */
export function makeCalendar(dataFile, chartDom) {
    const todayStr = getTodayString();
    const formatter = new Intl.DateTimeFormat(
        'en-US', { month: 'short', day: 'numeric' }
    );
    const BASE_HEIGHT = 120;
    const blockHeight = chartDom.offsetWidth * BASE_HEIGHT / 900;
    fetch(dataFile).then(res => res.json()).then(data => {
        var option = {
            backgroundColor: 'transparent',
            title: {
                top: 30,
                left: 'center',
                text: 'Unset Title',
            },
            tooltip: {
                trigger: 'item',
                formatter: (/** @type Record<string, any> */ params) => {
                    const [year, month, day] = params.data[0].split('-');
                    const date = formatter.format(
                        new Date(year, month - 1, day)
                    );
                    return `${date}: ${params.data[1]} matches`;
                }
            },
            visualMap: {
                min: 0,
                max: 1000,
                type: 'continuous',
                orient: 'horizontal',
                top: 18,
                left: 30,
                itemHeight: BASE_HEIGHT + 20,
                inRange: {
                    color: [
                        "#50a3ba",
                        "#eac763",
                        "#d94e5d"
                    ]
                },
            },
            /** @type Record<string, any>[] */
            calendar: [],
            /** @type Record<string, any>[] */
            series: []
        };
        var n_years = Object.keys(data.entries).length;
        Object.entries(data.entries).toReversed().forEach(([year, data], i) => {
            option.calendar.push({
                top: (i + 5 / 8) * blockHeight,
                left: 30,
                right: 60,
                cellSize: ['auto', 13 * blockHeight / 120],
                range: year,
                itemStyle: {
                    borderWidth: 0.5
                },
                yearLabel: {
                    show: true,
                    position: 'right',
                },
                dayLabel: {
                    firstDay: 1,
                    fontFamily: 'Monospace',
                },
                monthLabel: {
                    show: i === n_years-1,
                    fontFamily: 'Monospace',
                    position: 'end',
                },
            });
            option.series.push({
                type: 'heatmap',
                coordinateSystem: 'calendar',
                calendarIndex: i,
                data: data
            });
        });
        chartDom.style.height = `${(n_years + 5 / 8) * blockHeight} px`;
        option.visualMap.max = data.max;
        option.title.text = `${data.subarchetype} - #Matches Played`;
        option.series.push({
            type: 'custom',
            coordinateSystem: 'calendar',
            calendarIndex: 0,
            renderItem: (
                /** @type Record<string, any> */ params,
                /** @type Record<string, any> */ api
            ) => {
                const cellPoint = api.coord(todayStr);
                if(Number.isNaN(cellPoint[0]) || Number.isNaN(cellPoint[1]))
                    return;

                const width = params.coordSys.cellWidth - 3;
                const height = params.coordSys.cellHeight - 3;

                return {
                    type: 'rect',
                    shape: {
                        x: cellPoint[0] - width / 2,
                        y: cellPoint[1] - height / 2,
                        width: width,
                        height: height
                    },
                    style: {
                        fill: 'none',
                        stroke: '#39FF14',
                        lineWidth: 2,
                        lineDash: [2, 2]
                    }
                };
            },
            data: [todayStr]
        });
        var myChart = echarts.init(chartDom, 'dark');
        myChart.setOption(option);
        window.addEventListener('resize', () => {
            myChart.resize();
        });
    });
}
