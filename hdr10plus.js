(function () {
    'use strict';

    if (window.plugin_hdr10plus_combo_ready) return;
    window.plugin_hdr10plus_combo_ready = true;

    if (window.Lampa && Lampa.Manifest) {
        Lampa.Manifest.plugins = {
            type: 'other',
            version: '2.1.0',
            name: 'HDR10+ и Макс. качество',
            description: 'Приоритет HDR10+, затем максимальный вес и битрейт для TorrServer',
            component: 'hdr10plus_torrents'
        };
    }

    var HDR10PLUS_RE = /(hdr\s*10\s*\+|hdr10plus)/i;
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

        if (HDR10PLUS_RE.test(title)) tags.push('HDR10+');
        else if (/\b(dolby\s*vision|dovi|\bdv\b)\b/i.test(title)) tags.push('DV');
        else if (/\bhdr\b/i.test(title)) tags.push('HDR');

        return tags.join(' • ');
    }

    function isAcceptableQuality(item) {
        var title = item.Title || '';
        if (BAD_RE.test(title)) return false;
        if (HDR10PLUS_RE.test(title)) return true;

        var isUHD = UHD_RE.test(title);
        var isFHD = FHD_RE.test(title);
        var isRemux = REMUX_RE.test(title);
        var isRip = RIP_RE.test(title);
        var sizeGb = (item.Size || 0) / (1024 * 1024 * 1024);

        if (!isUHD && !isFHD && !isRemux) return false;
        if (isRip && !isUHD && sizeGb < 8) return false;

        return true;
    }

    function compareTorrents(a, b) {
        // 1. Приоритет HDR10+
        var aHdr = HDR10PLUS_RE.test(a.Title || '') ? 1 : 0;
        var bHdr = HDR10PLUS_RE.test(b.Title || '') ? 1 : 0;
        if (bHdr !== aHdr) return bHdr - aHdr;

        // 2. Живые раздачи (сиды > 0) выше мёртвых
        var aAlive = (a.Seeders || 0) > 0 ? 1 : 0;
        var bAlive = (b.Seeders || 0) > 0 ? 1 : 0;
        if (bAlive !== aAlive) return bAlive - aAlive;

        // 3. Вес файла (размер) по убыванию
        var aSize = a.Size || 0;
        var bSize = b.Size || 0;
        if (bSize !== aSize) return bSize - aSize;

        // 4. При равном весе — больше сидов
        return (b.Seeders || 0) - (a.Seeders || 0);
    }

    function getParserBase() {
        var url = Lampa.Storage.get('jackett_url', '') || 'https://jacred.xyz';
        url = String(url).trim().replace(/\/+$/, '');
        if (url.indexOf('http://') !== 0 && url.indexOf('https://') !== 0) {
            url = 'https://' + url;
        }
        return url;
    }

    function createTorrentComponent(mode) {
        return function (object) {
            var network = new Lampa.Reguest();
            var scroll = new Lampa.Scroll({ mask: true, over: true });
            var html = $('<div class="hdr10plus-combo-list"></div>');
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
                    var list = [];

                    for (var i = 0; i < allResults.length; i++) {
                        var item = allResults[i];
                        var title = item.Title || '';
                        var uid = item.MagnetUri || item.Link || title;
                        if (seen[uid]) continue;
                        seen[uid] = true;

                        if (mode === 'hdr10plus') {
                            if (!HDR10PLUS_RE.test(title)) continue;
                            list.push(item);
                        } else {
                            if (!isAcceptableQuality(item)) continue;
                            list.push(item);
                        }
                    }

                    list.sort(compareTorrents);

                    if (list.length) {
                        self.build(list);
                    } else {
                        self.empty(
                            mode === 'hdr10plus'
                                ? 'Раздачи с HDR10+ не найдены'
                                : 'Подходящие раздачи высокого качества не найдены'
                        );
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
        };
    }

    function addMovieButtons(render, movie) {
        if (!render || !render.length) return;

        var torrentBtn = render.find('.view--torrent');
        if (!torrentBtn.length) return;

        if (!render.find('.view--maxquality').length) {
            var mqBtn = $(
                '<div class="full-start__button selector view--maxquality">' +
                    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                        '<path d="M12 3L14.8 8.7L21 9.6L16.5 14L17.6 20.2L12 17.3L6.4 20.2L7.5 14L3 9.6L9.2 8.7L12 3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
                    '</svg>' +
                    '<span>Макс. качество</span>' +
                '</div>'
            );

            mqBtn.on('hover:enter', function () {
                Lampa.Activity.push({
                    url: '',
                    title: 'Макс. качество: ' + (movie.title || movie.name || ''),
                    component: 'maxquality_torrents',
                    movie: movie,
                    page: 1
                });
            });

            torrentBtn.after(mqBtn);
        }

        if (!render.find('.view--hdr10plus').length) {
            var hdrBtn = $(
                '<div class="full-start__button selector view--hdr10plus">' +
                    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                        '<rect x="2" y="5" width="20" height="14" rx="3" stroke="currentColor" stroke-width="2"/>' +
                        '<path d="M6 15V9M6 12H10M10 15V9M14 12H18M16 10V14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
                    '</svg>' +
                    '<span>HDR10+</span>' +
                '</div>'
            );

            hdrBtn.on('hover:enter', function () {
                Lampa.Activity.push({
                    url: '',
                    title: 'HDR10+: ' + (movie.title || movie.name || ''),
                    component: 'hdr10plus_torrents',
                    movie: movie,
                    page: 1
                });
            });

            torrentBtn.after(hdrBtn);
        }
    }

    function startPlugin() {
        Lampa.Component.add('hdr10plus_torrents', createTorrentComponent('hdr10plus'));
        Lampa.Component.add('maxquality_torrents', createTorrentComponent('maxquality'));

        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite') {
                addMovieButtons(e.object.activity.render(), e.data.movie);
            }
        });

        try {
            var active = Lampa.Activity.active();
            if (active && active.component === 'full' && active.card) {
                addMovieButtons(active.activity.render(), active.card);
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
