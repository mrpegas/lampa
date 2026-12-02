(function () {
    'use strict';

    if (window.plugin_maxquality_ready) return;
    window.plugin_maxquality_ready = true;

    if (window.Lampa && Lampa.Manifest) {
        Lampa.Manifest.plugins = {
            type: 'other',
            version: '1.0.0',
            name: 'Макс. качество и битрейт',
            description: 'Подбор торрентов в максимальном качестве (Remux / 4K / высокий битрейт) для TorrServer',
            component: 'maxquality_torrents'
        };
    }

    var BAD_RE = /\b(camrip|ts|telesync|telecine|hdts|cam|scr|screener|dvdscr|workprint|tvrip|satrip|iptvrip|vhsrip)\b/i;
    var UHD_RE = /\b(2160p|4k|uhd)\b/i;
    var FHD_RE = /\b(1080p|1080i)\b/i;
    var REMUX_RE = /\b(bdremux|uhd\s*bdremux|remux|blu-?ray|bdmv|iso)\b/i;
    var WEBDL_RE = /\b(web-?dl)\b/i;
    var RIP_RE = /\b(bdrip|hdrip|web-?dlrip|webrip|dvdrip|brrip|hdtvrip)\b/i;

    function formatSize(bytes) {
        if (!bytes) return '';
        var gb = bytes / (1024 * 1024 * 1024);
        if (gb >= 1) return gb.toFixed(2) + ' GB';
        return (bytes / (1024 * 1024)).toFixed(0) + ' MB';
    }

    function calcBitrateMbps(bytes, movie) {
        if (!bytes || !movie || movie.first_air_date) return 0;
        var runtimeMin = parseInt(movie.runtime, 10);
        if (!runtimeMin || runtimeMin < 20) return 0;
        var mbits = (bytes * 8) / (1000 * 1000);
        return mbits / (runtimeMin * 60);
    }

    function extractTags(title) {
        var tags = [];
        if (UHD_RE.test(title)) tags.push('2160p');
        else if (FHD_RE.test(title)) tags.push('1080p');

        if (/\b(bdremux|remux)\b/i.test(title)) tags.push('Remux');
        else if (/\b(blu-?ray|bdmv)\b/i.test(title)) tags.push('Blu-Ray');
        else if (WEBDL_RE.test(title)) tags.push('WEB-DL');

        if (/(hdr\s*10\s*\+|hdr10plus)/i.test(title)) tags.push('HDR10+');
        else if (/\b(dolby\s*vision|dovi|\bdv\b)\b/i.test(title)) tags.push('DV');
        else if (/\bhdr\b/i.test(title)) tags.push('HDR');

        return tags.join(' • ');
    }

    function scoreItem(item) {
        var title = item.Title || '';
        if (BAD_RE.test(title)) return -1;

        var isUHD = UHD_RE.test(title);
        var isFHD = FHD_RE.test(title);
        var isRemux = REMUX_RE.test(title);
        var isWebDL = WEBDL_RE.test(title);
        var isRip = RIP_RE.test(title);
        var sizeGb = (item.Size || 0) / (1024 * 1024 * 1024);
        var seeds = item.Seeders || 0;

        // Отсекаем мелкие пережатые файлы (меньше 3 ГБ для фильмов)
        if (!isUHD && !isFHD && !isRemux) return -1;
        if (isRip && !isUHD && sizeGb < 8) return -1;

        var tier = 0;
        if (isUHD && isRemux) tier = 6000;
        else if (isUHD && isWebDL) tier = 5000;
        else if (isUHD) tier = 4500;
        else if (isFHD && isRemux) tier = 3500;
        else if (isFHD && isWebDL) tier = 2500;
        else if (isFHD) tier = 1500;
        else if (isRemux) tier = 1000;

        // Раздачи с 0 сидов опускаем в самый низ списка
        var seedBonus = seeds > 0 ? 500 : -3000;
        // Основной вес внутри тира — размер (битрейт)
        var sizeScore = Math.min(sizeGb, 200) * 5;

        return tier + seedBonus + sizeScore;
    }

    function getParserBase() {
        var url = Lampa.Storage.get('jackett_url', '') || 'https://jacred.xyz';
        url = String(url).trim().replace(/\/+$/, '');
        if (url.indexOf('http://') !== 0 && url.indexOf('https://') !== 0) {
            url = 'https://' + url;
        }
        return url;
    }

    function Component(object) {
        var network = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var html = $('<div class="maxquality-list"></div>');
        var movie = object.movie || {};
        var last;
        var self = this;

        this.create = function () {
            this.activity.loader(true);
            this.search();
            return this.render();
        };

        this.search = function () {
            var base = getParserBase();
            var key = Lampa.Storage.get('jackett_key', '') || '';
            var queries = [];

            if (movie.original_title || movie.original_name) {
                queries.push(movie.original_title || movie.original_name);
            }
            if (movie.title || movie.name) {
                var ru = movie.title || movie.name;
                if (queries.indexOf(ru) === -1) queries.push(ru);
            }

            if (!queries.length) {
                this.empty('Нет названия фильма для поиска');
                return;
            }

            var allResults = [];
            var pending = queries.length;

            function finishOne() {
                pending--;
                if (pending > 0) return;

                var seen = {};
                var ranked = [];

                for (var i = 0; i < allResults.length; i++) {
                    var item = allResults[i];
                    var title = item.Title || '';
                    var uid = item.MagnetUri || item.Link || title;
                    if (seen[uid]) continue;
                    seen[uid] = true;

                    var score = scoreItem(item);
                    if (score < 0) continue;

                    item._mqScore = score;
                    ranked.push(item);
                }

                ranked.sort(function (a, b) {
                    if (b._mqScore !== a._mqScore) return b._mqScore - a._mqScore;
                    return (b.Size || 0) - (a.Size || 0);
                });

                if (ranked.length) {
                    self.build(ranked);
                } else {
                    self.empty('Подходящие раздачи высокого качества не найдены');
                }
            }

            for (var qIndex = 0; qIndex < queries.length; qIndex++) {
                (function (q) {
                    var reqUrl = base + '/api/v2.0/indexers/all/results?apikey=' +
                        encodeURIComponent(key) + '&Query=' + encodeURIComponent(q);

                    network.silent(reqUrl, function (data) {
                        if (data && data.Results && data.Results.length) {
                            allResults = allResults.concat(data.Results);
                        }
                        finishOne();
                    }, function () {
                        finishOne();
                    });
                })(queries[qIndex]);
            }
        };

        this.build = function (items) {
            this.activity.loader(false);
            scroll.minus();

            for (var i = 0; i < items.length; i++) {
                (function (item) {
                    var sizeStr = formatSize(item.Size);
                    var mbps = calcBitrateMbps(item.Size, movie);
                    var bitrateStr = mbps > 0 ? (' • ~' + mbps.toFixed(1) + ' Мбит/с') : '';
                    var tagsStr = extractTags(item.Title || '');
                    var seeds = item.Seeders || 0;
                    var peers = item.Peers || 0;
                    var tracker = item.Tracker || '';

                    var card = $(
                        '<div class="torrent-item selector layer--visible">' +
                            '<div class="torrent-item__title">' + (item.Title || '') + '</div>' +
                            '<div class="torrent-item__details">' +
                                '<div class="torrent-item__date">' + (tagsStr ? tagsStr + ' | ' : '') + tracker + '</div>' +
                                '<div class="torrent-item__seeds">Сиды: <span>' + seeds + '</span> / Пиры: <span>' + peers + '</span></div>' +
                                '<div class="torrent-item__size">' + sizeStr + bitrateStr + '</div>' +
                            '</div>' +
                        '</div>'
                    );

                    card.on('hover:focus', function (e) {
                        last = e.target;
                        scroll.update(card, true);
                    });

                    card.on('hover:enter', function () {
                        if (Lampa.Torrent && typeof Lampa.Torrent.start === 'function') {
                            Lampa.Torrent.start(item, movie);
                        } else {
                            Lampa.Noty.show('Не удалось передать торрент в TorrServer');
                        }
                    });

                    scroll.append(card);
                })(items[i]);
            }

            html.append(scroll.render());
            this.start();
        };

        this.empty = function (text) {
            this.activity.loader(false);
            html.append('<div class="empty"><div class="empty__title">' + text + '</div></div>');
            this.start();
        };

        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render());
                    Lampa.Controller.collectionFocus(last || false, scroll.render());
                },
                left: function () {
                    if (Navigator.canmove('left')) Navigator.move('left');
                    else Lampa.Controller.toggle('menu');
                },
                right: function () {
                    Navigator.move('right');
                },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () {
                    if (Navigator.canmove('down')) Navigator.move('down');
                },
                back: function () {
                    Lampa.Activity.backward();
                }
            });

            Lampa.Controller.toggle('content');
        };

        this.pause = function () {};
        this.stop = function () {};
        this.render = function () {
            return html;
        };
        this.destroy = function () {
            network.clear();
            scroll.destroy();
            html.remove();
        };
    }

    function addMovieButton(render, movie) {
        if (!render || !render.length || render.find('.view--maxquality').length) return;

        var torrentBtn = render.find('.view--torrent');
        if (!torrentBtn.length) return;

        var btn = $(
            '<div class="full-start__button selector view--maxquality">' +
                '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                    '<path d="M12 3L14.8 8.7L21 9.6L16.5 14L17.6 20.2L12 17.3L6.4 20.2L7.5 14L3 9.6L9.2 8.7L12 3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
                '</svg>' +
                '<span>Макс. качество</span>' +
            '</div>'
        );

        btn.on('hover:enter', function () {
            Lampa.Activity.push({
                url: '',
                title: 'Макс. качество: ' + (movie.title || movie.name || ''),
                component: 'maxquality_torrents',
                movie: movie,
                page: 1
            });
        });

        torrentBtn.after(btn);
    }

    function startPlugin() {
        Lampa.Component.add('maxquality_torrents', Component);

        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite') {
                addMovieButton(e.object.activity.render(), e.data.movie);
            }
        });

        try {
            var active = Lampa.Activity.active();
            if (active && active.component === 'full' && active.card) {
                addMovieButton(active.activity.render(), active.card);
            }
        } catch (err) {}
    }

    if (window.appready) {
        startPlugin();
    } else if (window.Lampa && Lampa.Listener) {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
    }
})();
