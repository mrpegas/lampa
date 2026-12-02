(function () {
    'use strict';

    if (window.plugin_hdr10plus_ready) return;
    window.plugin_hdr10plus_ready = true;

    if (window.Lampa && Lampa.Manifest) {
        Lampa.Manifest.plugins = {
            type: 'other',
            version: '1.0.0',
            name: 'HDR10+ Торренты',
            description: 'Поиск раздач HDR10+ через парсер для TorrServer',
            component: 'hdr10plus_torrents'
        };
    }

    var HDR10PLUS_RE = /(hdr\s*10\s*\+|hdr10plus)/i;

    function formatSize(bytes) {
        if (!bytes) return '';
        var gb = bytes / (1024 * 1024 * 1024);
        if (gb >= 1) return gb.toFixed(2) + ' GB';
        return (bytes / (1024 * 1024)).toFixed(0) + ' MB';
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
        var html = $('<div class="hdr10plus-list"></div>');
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
                var filtered = [];

                for (var i = 0; i < allResults.length; i++) {
                    var item = allResults[i];
                    var title = item.Title || '';
                    if (!HDR10PLUS_RE.test(title)) continue;

                    var uid = item.MagnetUri || item.Link || title;
                    if (seen[uid]) continue;
                    seen[uid] = true;
                    filtered.push(item);
                }

                filtered.sort(function (a, b) {
                    return (b.Seeders || 0) - (a.Seeders || 0);
                });

                if (filtered.length) {
                    self.build(filtered);
                } else {
                    self.empty('Раздачи с HDR10+ не найдены');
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
                    var seeds = item.Seeders || 0;
                    var peers = item.Peers || 0;
                    var tracker = item.Tracker || '';

                    var card = $(
                        '<div class="torrent-item selector layer--visible">' +
                            '<div class="torrent-item__title">' + (item.Title || '') + '</div>' +
                            '<div class="torrent-item__details">' +
                                '<div class="torrent-item__date">' + tracker + '</div>' +
                                '<div class="torrent-item__seeds">Сиды: <span>' + seeds + '</span> / Пиры: <span>' + peers + '</span></div>' +
                                '<div class="torrent-item__size">' + sizeStr + '</div>' +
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
        if (!render || !render.length || render.find('.view--hdr10plus').length) return;

        var torrentBtn = render.find('.view--torrent');
        if (!torrentBtn.length) return;

        var btn = $(
            '<div class="full-start__button selector view--hdr10plus">' +
                '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                    '<rect x="2" y="5" width="20" height="14" rx="3" stroke="currentColor" stroke-width="2"/>' +
                    '<path d="M6 15V9M6 12H10M10 15V9M14 12H18M16 10V14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
                '</svg>' +
                '<span>HDR10+</span>' +
            '</div>'
        );

        btn.on('hover:enter', function () {
            Lampa.Activity.push({
                url: '',
                title: 'HDR10+: ' + (movie.title || movie.name || ''),
                component: 'hdr10plus_torrents',
                movie: movie,
                page: 1
            });
        });

        torrentBtn.after(btn);
    }

    function startPlugin() {
        Lampa.Component.add('hdr10plus_torrents', Component);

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
