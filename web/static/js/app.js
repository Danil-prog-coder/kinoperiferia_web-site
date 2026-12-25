/* Кинопериферия — прогрессивное улучшение.
   Без JS сайт полностью работоспособен: фильтры каталога — обычные ссылки,
   форма заявки — обычный submit, карточка изделия — отдельная страница.
   Этот файл добавляет фильтрацию без перезагрузки, быстрый просмотр в
   боковой панели, шапку со scroll-spy, мобильное меню и список изделий
   в форме заявки. Анимации — только opacity и transform, чтобы браузер
   вёл их на видеокарте и не перерисовывал страницу. */
(function () {
  'use strict';

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── Корзина заявки ────────────────────────────────────────────────
     Живёт в localStorage браузера — на сайте нет аккаунтов и оплаты,
     корзина лишь собирает список для одной заявки перед отправкой в
     /order. Каждая позиция — изделие, выбранное исполнение (строкой,
     если было) и количество. */
  var CART_KEY = 'kp:cart';

  function cartRead() {
    try {
      var raw = window.localStorage.getItem(CART_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function cartWrite(list) {
    try { window.localStorage.setItem(CART_KEY, JSON.stringify(list)); } catch (e) { /* приватный режим — корзина проживёт только вкладку */ }
    cartSync();
  }

  function cartClear() {
    try { window.localStorage.removeItem(CART_KEY); } catch (e) {}
    cartSync();
  }

  function cartLineKey(item) { return item.slug + '|' + (item.variant || ''); }

  function cartAdd(item) {
    var list = cartRead();
    var key = cartLineKey(item);
    var existing = list.filter(function (x) { return cartLineKey(x) === key; })[0];
    if (existing) {
      existing.qty = Math.min(50, (existing.qty || 1) + item.qty);
    } else {
      list.push(item);
    }
    cartWrite(list);
  }

  function cartRemove(index) {
    var list = cartRead();
    list.splice(index, 1);
    cartWrite(list);
  }

  function cartSetQty(index, qty) {
    var list = cartRead();
    if (!list[index]) return;
    list[index].qty = Math.max(1, Math.min(50, Math.round(qty) || 1));
    cartWrite(list);
  }

  function cartCount() {
    return cartRead().reduce(function (sum, x) { return sum + (x.qty || 1); }, 0);
  }

  function formatRub(v) {
    var s = String(Math.round(v));
    var out = '';
    for (var i = 0; i < s.length; i++) {
      if (i > 0 && (s.length - i) % 3 === 0) out += ' ';
      out += s[i];
    }
    return out + ' ₽';
  }

  function cartSync() {
    var count = cartCount();
    Array.prototype.slice.call(document.querySelectorAll('[data-cart-count]')).forEach(function (el) {
      el.textContent = String(count);
      el.hidden = count === 0;
    });
    renderCartOnOrderPage();
  }

  /* Список корзины на странице /order: рисуется только там, где есть
     контейнер data-cart-list. Пока корзина пуста, остаётся обычный
     select одиночного изделия — без JS это единственный путь заказа. */
  function renderCartOnOrderPage() {
    var list = document.querySelector('[data-cart-list]');
    if (!list) return;
    var items = cartRead();
    var itemsInput = document.querySelector('[data-cart-items-input]');
    var productField = document.querySelector('[data-product-field]');

    if (!items.length) {
      list.hidden = true;
      list.innerHTML = '';
      if (itemsInput) itemsInput.value = '';
      if (productField) productField.hidden = false;
      return;
    }

    if (productField) productField.hidden = true;
    list.hidden = false;

    var rows = items.map(function (item) {
      var unit = typeof item.price === 'number' ? item.price : 0;
      var lineLabel = unit ? formatRub(unit * item.qty) : (item.priceLabel || 'XXX');
      var media = item.image
        ? '<img class="cart-item__img" src="' + esc(item.image) + '" alt="">'
        : '<span class="cart-item__ph" aria-hidden="true">КП</span>';
      return (
        '<li class="cart-item">' +
          '<div class="cart-item__media">' + media + '</div>' +
          '<div class="cart-item__body">' +
            '<span class="cart-item__name">' + esc(item.name) + '</span>' +
            (item.variant ? '<span class="cart-item__variant">' + esc(item.variant) + '</span>' : '') +
            '<div class="cart-item__row">' +
              '<div class="qty" data-qty>' +
                '<button type="button" data-qty-dec aria-label="Меньше">−</button>' +
                '<span class="qty__value">' + esc(item.qty) + '</span>' +
                '<button type="button" data-qty-inc aria-label="Больше">+</button>' +
              '</div>' +
              '<span class="cart-item__price mono">' + esc(lineLabel) + '</span>' +
              '<button type="button" class="cart-item__remove" data-cart-remove aria-label="Убрать из заявки">×</button>' +
            '</div>' +
          '</div>' +
        '</li>'
      );
    }).join('');

    var knownTotal = items.reduce(function (sum, item) { return sum + (typeof item.price === 'number' ? item.price : 0) * item.qty; }, 0);
    var hasUnknown = items.some(function (item) { return !item.price; });
    var totalLabel = (hasUnknown ? 'от ' : '') + formatRub(knownTotal);

    list.innerHTML =
      '<p class="label">Корзина заявки</p>' +
      '<ul class="cart-item-list">' + rows + '</ul>' +
      '<div class="cart-total"><span>Итого</span><span class="mono">' + totalLabel + '</span></div>';

    list.querySelectorAll('[data-qty-inc]').forEach(function (btn, i) {
      btn.addEventListener('click', function () { cartSetQty(i, items[i].qty + 1); });
    });
    list.querySelectorAll('[data-qty-dec]').forEach(function (btn, i) {
      btn.addEventListener('click', function () {
        if (items[i].qty <= 1) cartRemove(i); else cartSetQty(i, items[i].qty - 1);
      });
    });
    list.querySelectorAll('[data-cart-remove]').forEach(function (btn, i) {
      btn.addEventListener('click', function () { cartRemove(i); });
    });

    if (itemsInput) {
      itemsInput.value = JSON.stringify(items.map(function (item) {
        return { slug: item.slug, variant: item.variant || '', qty: item.qty };
      }));
    }
  }

  /* Заявка ушла успешно — очищаем корзину, чтобы её не отправили повторно. */
  if (document.querySelector('[data-order-submitted]')) cartClear();

  cartSync();

  /* ── Шапка: фон и линия при скролле ────────────────────────────────── */
  var header = document.querySelector('[data-header]');
  if (header) {
    var scrolled = null;
    var syncHeader = function () {
      var now = window.scrollY > 4;
      if (now === scrolled) return; /* без лишних пересчётов стилей на каждом кадре */
      scrolled = now;
      if (now) header.setAttribute('data-scrolled', '');
      else header.removeAttribute('data-scrolled');
    };
    syncHeader();
    window.addEventListener('scroll', syncHeader, { passive: true });
  }

  /* ── Скользящий индикатор меню (как таб-бар iOS) ───────────────────── */
  var mainNav = document.querySelector('.masthead .nav');
  if (mainNav) {
    var indicator = document.createElement('span');
    indicator.className = 'nav__indicator';
    indicator.setAttribute('aria-hidden', 'true');
    mainNav.appendChild(indicator);

    var navTarget = null;
    /* classList.add/remove пишут атрибут class даже без изменений и будят
       MutationObserver — поэтому трогаем класс, только если он меняется. */
    var setVisible = function (on) {
      if (indicator.classList.contains('is-visible') !== on) indicator.classList.toggle('is-visible', on);
    };
    var placeIndicator = function (link) {
      if (!link || !mainNav.offsetWidth) {
        setVisible(false);
        return;
      }
      indicator.style.width = link.offsetWidth + 'px';
      indicator.style.height = link.offsetHeight + 'px';
      indicator.style.transform = 'translate(' + link.offsetLeft + 'px,' + link.offsetTop + 'px)';
      setVisible(true);
    };
    var syncIndicator = function () {
      placeIndicator(navTarget || mainNav.querySelector('a[aria-current], a.is-active'));
    };

    mainNav.addEventListener('pointerover', function (e) {
      var a = e.target.closest('a');
      if (a && mainNav.contains(a)) { navTarget = a; syncIndicator(); }
    });
    mainNav.addEventListener('pointerleave', function () {
      navTarget = null;
      syncIndicator();
    });
    new MutationObserver(syncIndicator).observe(mainNav, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-current']
    });
    window.addEventListener('resize', syncIndicator);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncIndicator);

    syncIndicator();
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { indicator.classList.add('is-ready'); });
    });
  }

  /* Прячет элемент после CSS-анимации закрытия (класс is-closing). Если
     анимаций нет (reduced motion) или событие не пришло — прячет сразу
     или по таймеру, чтобы элемент не завис полупрозрачным. */
  function hideAnimated(el, done) {
    if (reduced) { done(); return; }
    var finished = false;
    var finish = function () {
      if (finished) return;
      finished = true;
      el.classList.remove('is-closing');
      el.removeEventListener('animationend', onEnd);
      done();
    };
    var onEnd = function (e) { if (e.target === el || el.contains(e.target)) finish(); };
    el.classList.add('is-closing');
    el.addEventListener('animationend', onEnd);
    window.setTimeout(finish, 320);
  }

  /* ── Мобильное меню ────────────────────────────────────────────────── */
  var menuToggle = document.querySelector('[data-menu-toggle]');
  var mobileMenu = document.querySelector('[data-mobile-menu]');
  if (menuToggle && mobileMenu) {
    var closeMenu = function () {
      if (mobileMenu.hidden || mobileMenu.classList.contains('is-closing')) return;
      menuToggle.setAttribute('aria-expanded', 'false');
      document.body.style.overflow = '';
      hideAnimated(mobileMenu, function () { mobileMenu.hidden = true; });
    };
    menuToggle.addEventListener('click', function () {
      if (!mobileMenu.hidden) { closeMenu(); return; }
      mobileMenu.classList.remove('is-closing');
      mobileMenu.hidden = false;
      menuToggle.setAttribute('aria-expanded', 'true');
      document.body.style.overflow = 'hidden';
    });
    mobileMenu.addEventListener('click', function (e) {
      if (e.target.closest('a')) closeMenu();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !mobileMenu.hidden) closeMenu();
    });
  }

  /* ── Scroll-spy: подсветка активного пункта меню ──────────────────── */
  var spyNav = document.querySelector('[data-scroll-spy]');
  if (spyNav && 'IntersectionObserver' in window) {
    var spyLinks = Array.prototype.slice.call(spyNav.querySelectorAll('a[href^="/#"], a[href^="#"]'));
    var sections = spyLinks
      .map(function (a) {
        var id = a.getAttribute('href').split('#')[1];
        return { link: a, section: id ? document.getElementById(id) : null };
      })
      .filter(function (x) { return x.section; });

    if (sections.length) {
      var spy = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          var match = sections.filter(function (x) { return x.section === entry.target; })[0];
          if (!match) return;
          if (entry.isIntersecting) {
            spyLinks.forEach(function (a) { a.classList.remove('is-active'); });
            match.link.classList.add('is-active');
          }
        });
      }, { rootMargin: '-40% 0px -55% 0px' });

      sections.forEach(function (x) { spy.observe(x.section); });
    }
  }

  /* ── Сортировка: отправляем форму сразу при выборе (JSON API/легаси) ─ */
  var sortSelect = document.getElementById('sort');
  if (sortSelect && sortSelect.form) {
    sortSelect.addEventListener('change', function () {
      sortSelect.form.submit();
    });
  }

  /* ── Фильтр по категориям без перезагрузки ────────────────────────── */
  var grid = document.getElementById('catalog-grid');
  var filters = Array.prototype.slice.call(document.querySelectorAll('[data-filter]'));

  function swapCatalog(url, push) {
    return fetch(url, { headers: { 'X-Requested-With': 'fetch' } })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var fresh = doc.querySelector('[data-catalog-body]');
        var current = document.querySelector('[data-catalog-body]');
        if (!fresh || !current) throw new Error('нет сетки каталога');
        current.replaceWith(fresh);
        grid = fresh.querySelector('#catalog-grid');

        var freshTabs = doc.querySelector('[data-catalog-tabs]');
        var liveTabs = document.querySelector('[data-catalog-tabs]');
        if (freshTabs && liveTabs) liveTabs.replaceWith(freshTabs);

        var counter = doc.querySelector('#catalog .section__note');
        var liveCounter = document.querySelector('#catalog .section__note');
        if (counter && liveCounter) liveCounter.textContent = counter.textContent;

        if (push) history.pushState({ catalog: url }, '', url);
        bindFilters();
      });
  }

  function bindFilters() {
    filters = Array.prototype.slice.call(document.querySelectorAll('[data-filter]'));
    filters.forEach(function (link) {
      link.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        if (!('fetch' in window) || !('DOMParser' in window)) return;
        e.preventDefault();
        swapCatalog(link.href, true).catch(function () {
          window.location.href = link.href;
        });
      });
    });
  }
  bindFilters();

  /* ── Быстрый просмотр изделия (боковая панель) ────────────────────── */
  var overlay = document.getElementById('quick-view');
  var lastFocus = null;
  var quickViewOpen = false;

  /* Фотография карточки и фотография в быстром просмотре получают на время
     перехода одно имя — браузер сам переводит одну в другую. */
  var MEDIA_NAME = 'kp-media';
  var activeMedia = null;

  function morphSupported() {
    return !reduced &&
      typeof document.startViewTransition === 'function' &&
      document.visibilityState === 'visible';
  }

  function morph(update) {
    if (!morphSupported()) {
      update();
      return { finished: Promise.resolve(), updateCallbackDone: Promise.resolve() };
    }
    var transition = document.startViewTransition(update);
    var guard = window.setTimeout(function () {
      if (typeof transition.skipTransition === 'function') transition.skipTransition();
    }, 350);
    var clearGuard = function () { window.clearTimeout(guard); };
    transition.updateCallbackDone.then(clearGuard, clearGuard);
    return transition;
  }

  function releaseMedia() {
    if (activeMedia) activeMedia.style.viewTransitionName = '';
    activeMedia = null;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function media(p) {
    var imgs = p.images && p.images.length ? p.images : (p.hasPhoto ? [p.image] : []);
    if (imgs.length > 1) {
      return '<div class="gallery" data-gallery>' +
        '<div class="gallery__track" tabindex="0" role="group" aria-label="Фотографии изделия, ' + imgs.length + ' шт.">' +
        imgs.map(function (src, i) {
          return '<img class="product__img gallery__slide" src="' + esc(src) + '" alt="' + esc(p.alt) + ', фото ' + (i + 1) + '"' +
            (i ? ' loading="lazy"' : '') + ' decoding="async">';
        }).join('') + '</div>' +
        '<button class="gallery__btn gallery__btn--prev" type="button" data-gallery-prev disabled aria-label="Предыдущее фото">‹</button>' +
        '<button class="gallery__btn gallery__btn--next" type="button" data-gallery-next aria-label="Следующее фото">›</button>' +
        '<div class="gallery__dots">' +
        imgs.map(function (_, i) {
          return '<button class="gallery__dot' + (i ? '' : ' is-active') + '" type="button" data-gallery-dot="' + i +
            '" aria-label="Фото ' + (i + 1) + ' из ' + imgs.length + '"></button>';
        }).join('') + '</div></div>';
    }
    if (imgs.length) {
      return '<img class="product__img" src="' + esc(imgs[0]) + '" alt="' + esc(p.alt) + '">';
    }
    return '<div class="ph" role="img" aria-label="Фотография изделия «' + esc(p.name) + '» появится позже">' +
      '<span class="ph__mark">КП</span><span class="ph__text">Фото скоро</span></div>';
  }

  /* Фото для текущего выбора: если у исполнения есть своя фотография —
     показываем её, иначе — фото изделия по умолчанию (или плашку). */
  function mediaFor(p, variant) {
    if (variant && variant.hasPhoto) {
      return { hasPhoto: true, image: variant.image, images: variant.images, alt: variant.alt || p.name, name: p.name };
    }
    return p;
  }

  /* Слайдер фотографий: листание стрелками, точками и свайпом (scroll-snap).
     Обработчики висят на document, поэтому работают и после замены разметки
     при выборе исполнения. */
  function gallerySlide(track) {
    return Math.round(track.scrollLeft / (track.clientWidth || 1));
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-gallery-prev], [data-gallery-next], [data-gallery-dot]');
    if (!btn) return;
    var gallery = btn.closest('[data-gallery]');
    var track = gallery && gallery.querySelector('.gallery__track');
    if (!track) return;
    e.preventDefault();
    var count = track.children.length;
    var idx = gallerySlide(track);
    if (btn.hasAttribute('data-gallery-prev')) idx -= 1;
    else if (btn.hasAttribute('data-gallery-next')) idx += 1;
    else idx = Number(btn.getAttribute('data-gallery-dot'));
    idx = Math.max(0, Math.min(count - 1, idx));
    var smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    track.scrollTo({ left: idx * track.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  });

  /* scroll не всплывает — слушаем в фазе перехвата. */
  document.addEventListener('scroll', function (e) {
    var track = e.target;
    if (!track || !track.classList || !track.classList.contains('gallery__track')) return;
    var idx = gallerySlide(track);
    var last = track.children.length - 1;
    var gallery = track.closest('[data-gallery]');
    gallery.querySelectorAll('.gallery__dot').forEach(function (d, i) { d.classList.toggle('is-active', i === idx); });
    var prev = gallery.querySelector('[data-gallery-prev]');
    var next = gallery.querySelector('[data-gallery-next]');
    if (prev) prev.disabled = idx <= 0;
    if (next) next.disabled = idx >= last;
  }, true);

  /* Кнопка «В корзину» и счётчик количества — общая логика для быстрого
     просмотра и страницы изделия. getSelectedVariant читает текущий выбор
     исполнения на момент клика (может меняться после привязки). */
  function bindAddToCart(scope, p, getSelectedVariant) {
    var valueEl = scope.querySelector('[data-qty-value]');
    var decBtn = scope.querySelector('[data-qty-dec]');
    var incBtn = scope.querySelector('[data-qty-inc]');
    var addBtn = scope.querySelector('[data-add-to-cart]');
    var qty = 1;

    function syncQty() { if (valueEl) valueEl.textContent = String(qty); }
    if (decBtn) decBtn.addEventListener('click', function () { qty = Math.max(1, qty - 1); syncQty(); });
    if (incBtn) incBtn.addEventListener('click', function () { qty = Math.min(50, qty + 1); syncQty(); });

    if (addBtn) {
      addBtn.addEventListener('click', function () {
        var variant = getSelectedVariant ? getSelectedVariant() : null;
        var chosenMedia = mediaFor(p, variant);
        cartAdd({
          slug: p.slug,
          name: p.name,
          variant: variant ? variant.values.join(' / ') : '',
          qty: qty,
          price: variant ? variant.price : (p.price || 0),
          priceLabel: variant ? variant.priceLabel : p.priceLabel,
          image: chosenMedia.hasPhoto ? chosenMedia.image : '',
          alt: chosenMedia.hasPhoto ? chosenMedia.alt : ''
        });
        var original = addBtn.textContent;
        addBtn.textContent = 'Добавлено ✓';
        addBtn.disabled = true;
        window.setTimeout(function () {
          addBtn.textContent = original;
          addBtn.disabled = false;
        }, 1200);
      });
    }
  }

  function variantsTable(p) {
    var variants = p.variants || [];
    if (!variants.length) return '';

    var head = (p.optionNames || []).map(function (name) {
      return '<th scope="col">' + esc(name) + '</th>';
    }).join('') + '<th scope="col" class="variants__price">Цена</th>';

    var rows = variants.map(function (v, i) {
      var cells = (v.values || []).map(function (value) {
        return '<td>' + esc(value) + '</td>';
      }).join('');
      var cls = 'variants__price' + (v.price || v.negotiable ? '' : ' variants__price--unknown');
      return '<tr data-variant="' + i + '">' + cells + '<td class="' + cls + '">' + esc(v.priceLabel) + '</td></tr>';
    }).join('');

    return '<table class="variants">' +
      '<caption class="variants__caption">Исполнения и цены — нажмите строку, чтобы выбрать</caption>' +
      '<thead><tr>' + head + '</tr></thead>' +
      '<tbody>' + rows + '</tbody></table>';
  }

  function renderOverlay(p) {
    var specs = (p.specs || []).map(function (s) {
      return '<div><dt>' + esc(s.name) + '</dt><dd>' + esc(s.value) + '</dd></div>';
    }).join('');

    var panel = overlay.querySelector('[data-qv-panel]');
    panel.innerHTML =
      '<div class="product">' +
        '<figure class="product__figure">' +
          '<div class="product__media" data-media>' + media(p) + '</div>' +
          '<figcaption class="product__caption">' + esc(p.art) + ' · ' + esc(p.categoryTitle) + '</figcaption>' +
        '</figure>' +
        '<div>' +
          '<div class="eyebrow product__tag">' + esc(p.tag) + '</div>' +
          '<h2 class="product__name">' + esc(p.name) + '</h2>' +
          '<p class="product__desc">' + esc(p.detail) + '</p>' +
          '<div class="product__price-row"><span class="product__price" data-price>' + esc(p.priceLabel) +
            '</span>' + (p.oldPriceLabel ? '<span class="product__old">' + esc(p.oldPriceLabel) + '</span>' : '') + '</div>' +
          variantsTable(p) +
          '<dl class="specs">' + specs + '</dl>' +
          '<div class="product__cart-row">' +
            '<div class="qty" data-qty>' +
              '<button type="button" data-qty-dec aria-label="Меньше">−</button>' +
              '<span class="qty__value" data-qty-value>1</span>' +
              '<button type="button" data-qty-inc aria-label="Больше">+</button>' +
            '</div>' +
            '<button class="btn btn--dark" type="button" data-add-to-cart>В корзину</button>' +
          '</div>' +
          '<div class="product__actions">' +
            '<a class="btn btn--ghost" href="/order?product=' + encodeURIComponent(p.slug) + '">Оставить заявку</a>' +
            '<a class="btn btn--ghost" href="/product/' + encodeURIComponent(p.slug) + '">Открыть страницу</a>' +
          '</div>' +
        '</div>' +
      '</div>';

    var priceEl = panel.querySelector('[data-price]');
    var mediaEl = panel.querySelector('[data-media]');
    var selectedVariant = null;
    panel.querySelectorAll('.variants tbody tr').forEach(function (row) {
      row.addEventListener('click', function () {
        var idx = Number(row.getAttribute('data-variant'));
        var variant = (p.variants || [])[idx];
        if (!variant) return;
        selectedVariant = variant;
        panel.querySelectorAll('.variants tbody tr').forEach(function (r) { r.classList.remove('is-selected'); });
        row.classList.add('is-selected');
        if (priceEl) priceEl.textContent = variant.priceLabel;
        if (mediaEl) mediaEl.innerHTML = media(mediaFor(p, variant));
      });
    });

    bindAddToCart(panel, p, function () { return selectedVariant; });
  }

  /* Данные изделия запрашиваются заранее — когда курсор лёг на карточку или
     палец коснулся её. К моменту клика JSON и первое фото уже в кеше, и
     быстрый просмотр открывается без паузы. */
  var productCache = {};
  function loadProduct(slug) {
    if (!productCache[slug]) {
      productCache[slug] = fetch('/api/products/' + encodeURIComponent(slug), { headers: { Accept: 'application/json' } })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (p) {
          var first = p.images && p.images.length ? p.images[0] : (p.hasPhoto ? p.image : '');
          if (first) { var img = new Image(); img.decoding = 'async'; img.src = first; }
          return p;
        });
      productCache[slug].catch(function () { delete productCache[slug]; });
    }
    return productCache[slug];
  }

  function prefetchFromEvent(e) {
    var card = e.target.closest ? e.target.closest('[data-quick-view]') : null;
    if (card) loadProduct(card.getAttribute('data-quick-view')).catch(function () {});
  }
  if ('fetch' in window) {
    document.addEventListener('pointerover', prefetchFromEvent, { passive: true });
    document.addEventListener('touchstart', prefetchFromEvent, { passive: true });
    document.addEventListener('focusin', prefetchFromEvent);
  }

  function openQuickView(card, slug, href) {
    return loadProduct(slug)
      .then(function (p) {
        lastFocus = document.activeElement;

        releaseMedia();
        if (morphSupported() && card) {
          activeMedia = card.querySelector('.card__media');
          if (activeMedia) activeMedia.style.viewTransitionName = MEDIA_NAME;
        }

        var transition = morph(function () {
          if (activeMedia) activeMedia.style.viewTransitionName = '';
          overlay.classList.remove('is-closing');
          renderOverlay(p);
          var figure = overlay.querySelector('.product__figure');
          if (figure && activeMedia) figure.style.viewTransitionName = MEDIA_NAME;
          quickViewOpen = true;
          overlay.hidden = false;
          overlay.removeAttribute('aria-hidden');
          var scroller = overlay.querySelector('[data-qv-panel]');
          if (scroller) scroller.scrollTop = 0;
          document.body.style.overflow = 'hidden';
        });

        history.pushState({ quickView: slug }, '', href);

        return transition.updateCallbackDone.then(function () {
          var close = overlay.querySelector('.qv__close');
          if (close) close.focus();
        });
      });
  }

  function hideOverlay() {
    overlay.classList.remove('is-closing');
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    var panel = overlay.querySelector('[data-qv-panel]');
    if (panel) panel.innerHTML = '';
  }

  function closeQuickView(pop) {
    if (!quickViewOpen) return;
    quickViewOpen = false;
    document.body.style.overflow = '';

    if (morphSupported() && activeMedia) {
      var figure = overlay.querySelector('.product__figure');
      var transition = morph(function () {
        if (figure) figure.style.viewTransitionName = '';
        if (activeMedia) activeMedia.style.viewTransitionName = MEDIA_NAME;
        hideOverlay();
      });
      transition.finished.then(releaseMedia, releaseMedia);
    } else {
      releaseMedia();
      hideAnimated(overlay, function () {
        if (!quickViewOpen) hideOverlay();
      });
    }

    if (!pop) history.back();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  if (overlay) {
    document.addEventListener('click', function (e) {
      var closer = e.target.closest ? e.target.closest('[data-close]') : null;
      if (closer) {
        e.preventDefault();
        closeQuickView(false);
        return;
      }

      var card = e.target.closest ? e.target.closest('[data-quick-view]') : null;
      if (!card) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      if (!('fetch' in window)) return;
      e.preventDefault();
      openQuickView(card, card.getAttribute('data-quick-view'), card.href).catch(function () {
        window.location.href = card.href;
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !overlay.hidden) closeQuickView(false);
    });

    window.addEventListener('popstate', function () {
      if (quickViewOpen) {
        closeQuickView(true);
        return;
      }
      if (document.getElementById('catalog-grid')) {
        swapCatalog(window.location.href, false).catch(function () {
          window.location.reload();
        });
      }
    });
  }

  /* ── Страница изделия: смена фото и цены по исполнению ────────────── */
  var productArticle = document.querySelector('[data-product-page]');
  if (productArticle && 'fetch' in window) {
    var productSlug = productArticle.getAttribute('data-product-page');
    fetch('/api/products/' + encodeURIComponent(productSlug), { headers: { Accept: 'application/json' } })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (p) {
        var priceEl = productArticle.querySelector('[data-price]');
        var mediaEl = productArticle.querySelector('[data-media]');
        var selectedVariant = null;
        productArticle.querySelectorAll('.variants tbody tr[data-variant]').forEach(function (row) {
          row.addEventListener('click', function () {
            var idx = Number(row.getAttribute('data-variant'));
            var variant = (p.variants || [])[idx];
            if (!variant) return;
            selectedVariant = variant;
            productArticle.querySelectorAll('.variants tbody tr').forEach(function (r) { r.classList.remove('is-selected'); });
            row.classList.add('is-selected');
            if (priceEl) priceEl.textContent = variant.priceLabel;
            if (mediaEl) mediaEl.innerHTML = media(mediaFor(p, variant));
          });
        });
        bindAddToCart(productArticle, p, function () { return selectedVariant; });
      })
      .catch(function () { /* без JS/API таблица исполнений остаётся статичной — цену и фото не переключить, но страница рабочая */ });
  }

  /* ── Список «Изделие» в форме заявки ─────────────────────────────────
     Нативный select остаётся в форме (его значение и отправляется), а
     поверх собирается свой список в стиле сайта: превью, артикул, цена,
     группы по разделам, поиск. Роли ARIA — combobox/listbox: читалки
     экрана видят обычный выпадающий список. */
  var SVG_CHEVRON = '<svg class="kp-select__chevron" viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1.5l5 5 5-5"/></svg>';
  var SVG_CHECK = '<svg class="kp-select__check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5"/></svg>';
  var SVG_SEARCH = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg>';
  var SVG_PLUS = '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M7 2v10M2 7h10"/></svg>';
  var selectSeq = 0;

  function selectRowHTML(o) {
    var thumb;
    if (!o.value) thumb = '<span class="kp-select__thumb kp-select__thumb--custom">' + SVG_PLUS + '</span>';
    else if (o.image) thumb = '<span class="kp-select__thumb"><img src="' + esc(o.image) + '" alt="" loading="lazy" decoding="async"></span>';
    else thumb = '<span class="kp-select__thumb kp-select__thumb--ph">КП</span>';
    return thumb +
      '<span class="kp-select__text">' +
        (o.art ? '<span class="kp-select__art">' + esc(o.art) + '</span>' : '<span class="kp-select__art">Под ваш сетап</span>') +
        '<span class="kp-select__name">' + esc(o.name) + '</span>' +
      '</span>' +
      (o.price ? '<span class="kp-select__price">' + esc(o.price) + '</span>' : '');
  }

  function enhanceSelect(native) {
    var uid = 'kp-select-' + (++selectSeq);
    var label = native.id ? document.querySelector('label[for="' + native.id + '"]') : null;

    /* Модель: группы и опции из разметки select */
    var options = [];
    var groups = [];
    Array.prototype.forEach.call(native.children, function (node) {
      if (node.tagName === 'OPTGROUP') {
        var g = { label: node.label, items: [] };
        groups.push(g);
        Array.prototype.forEach.call(node.children, function (opt) { g.items.push(readOption(opt)); });
      } else if (node.tagName === 'OPTION') {
        groups.push({ label: '', items: [readOption(node)] });
      }
    });
    function readOption(opt) {
      var o = {
        el: opt,
        value: opt.value,
        art: opt.getAttribute('data-art') || '',
        name: opt.getAttribute('data-name') || (opt.value ? opt.textContent : 'Кастомное изделие'),
        price: opt.getAttribute('data-price') || '',
        image: opt.getAttribute('data-image') || ''
      };
      o.search = (o.art + ' ' + o.name + ' ' + o.art.replace(/\D/g, '')).toLowerCase();
      options.push(o);
      return o;
    }

    var root = document.createElement('div');
    root.className = 'kp-select';
    native.parentNode.insertBefore(root, native);
    root.appendChild(native);
    native.classList.add('kp-select__native');
    native.tabIndex = -1;
    native.setAttribute('aria-hidden', 'true');

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'kp-select__trigger';
    trigger.id = uid + '-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', uid + '-list');
    root.appendChild(trigger);

    if (label) {
      label.id = label.id || uid + '-label';
      label.removeAttribute('for');
      label.addEventListener('click', function () { trigger.focus(); });
      trigger.setAttribute('aria-labelledby', label.id + ' ' + trigger.id);
    }

    var panel = document.createElement('div');
    panel.className = 'kp-select__panel';
    var listHTML = '';
    var idx = 0;
    groups.forEach(function (g, gi) {
      if (g.label) listHTML += '<li class="kp-select__group" role="presentation" data-group="' + gi + '">' + esc(g.label) + '</li>';
      g.items.forEach(function (o) {
        o.id = uid + '-opt-' + (idx++);
        o.group = gi;
        listHTML += '<li class="kp-select__option" role="option" id="' + o.id + '" aria-selected="false" data-value="' + esc(o.value) + '">' +
          selectRowHTML(o) + SVG_CHECK + '</li>';
      });
    });
    panel.innerHTML =
      '<div class="kp-select__search">' + SVG_SEARCH +
        '<input type="text" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="' + uid + '-list" ' +
        'aria-label="Поиск изделия по названию или артикулу" placeholder="Поиск: название или артикул" autocomplete="off" spellcheck="false">' +
      '</div>' +
      '<ul class="kp-select__list" role="listbox" id="' + uid + '-list"' + (label ? ' aria-labelledby="' + label.id + '"' : '') + '>' + listHTML + '</ul>' +
      '<p class="kp-select__empty" hidden>Ничего не нашлось — опишите изделие в поле ниже</p>';
    root.appendChild(panel);

    var search = panel.querySelector('input');
    var list = panel.querySelector('.kp-select__list');
    var empty = panel.querySelector('.kp-select__empty');
    options.forEach(function (o) { o.li = document.getElementById(o.id); });
    var groupEls = Array.prototype.slice.call(list.querySelectorAll('.kp-select__group'));

    var active = null;
    var isOpen = false;

    function current() {
      return options.filter(function (o) { return o.value === native.value; })[0] || options[0];
    }

    function renderTrigger() {
      var o = current();
      var shown = o.value ? o : { value: '', art: '', name: 'Не выбрано — опишу задачу сам', price: '' };
      trigger.innerHTML = selectRowHTML(shown) + SVG_CHEVRON;
      trigger.classList.toggle('is-empty', !o.value);
      options.forEach(function (x) { x.li.setAttribute('aria-selected', String(x === o)); });
    }

    function visible() { return options.filter(function (o) { return !o.li.hidden; }); }

    function setActive(o, scroll) {
      if (active) active.li.classList.remove('is-active');
      active = o;
      if (!o) { search.removeAttribute('aria-activedescendant'); return; }
      o.li.classList.add('is-active');
      search.setAttribute('aria-activedescendant', o.id);
      if (scroll) {
        /* Строку держим в видимой части с учётом липкого заголовка группы */
        var top = o.li.offsetTop - 34;
        var bottom = o.li.offsetTop + o.li.offsetHeight + 6;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
      }
    }

    function filter(q) {
      q = q.trim().toLowerCase();
      var any = false;
      options.forEach(function (o) {
        var hit = !q || o.search.indexOf(q) !== -1 || (!o.value && 'кастомное своё свое под заказ'.indexOf(q) !== -1);
        o.li.hidden = !hit;
        if (hit) any = true;
      });
      groupEls.forEach(function (g) {
        var gi = Number(g.getAttribute('data-group'));
        g.hidden = !options.some(function (o) { return o.group === gi && !o.li.hidden; });
      });
      empty.hidden = any;
      var v = visible();
      setActive(v.indexOf(active) !== -1 ? active : v[0] || null, true);
    }

    /* Список открывается вниз, как и ждёт глаз. Если снизу не помещается —
       плавно докручиваем страницу, но так, чтобы поле не уехало под липкую
       шапку. Вверх открываем, только когда докрутить некуда (конец
       страницы), а сверху места больше. */
    function headerOffset() {
      var h = document.querySelector('[data-header]');
      return (h ? h.offsetHeight : 0) + 12;
    }

    function place(allowScroll) {
      root.classList.remove('kp-select--up');
      var rect = trigger.getBoundingClientRect();
      var panelH = panel.offsetHeight;
      var overflow = rect.bottom + 8 + panelH + 16 - window.innerHeight;
      if (overflow <= 0) return;

      var doc = document.documentElement;
      var room = doc.scrollHeight - window.innerHeight - window.scrollY;
      var shift = Math.min(overflow, room, Math.max(0, rect.top - headerOffset()));
      var above = rect.top - headerOffset();
      var below = window.innerHeight - rect.bottom;

      if (shift < overflow && above > below && above >= panelH + 8) {
        root.classList.add('kp-select--up');
        return;
      }
      if (allowScroll && shift > 0) {
        window.scrollBy({ top: shift, behavior: reduced ? 'auto' : 'smooth' });
      }
    }

    function open() {
      if (isOpen) return;
      isOpen = true;
      search.value = '';
      filter('');
      place(true);
      root.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      var sel = current();
      setActive(sel, false);
      list.scrollTop = 0;
      setActive(sel, true);
      /* Фокус в поиск — без прыжка страницы на мобильных */
      try { search.focus({ preventScroll: true }); } catch (e) { search.focus(); }
      document.addEventListener('pointerdown', onOutside, true);
    }

    function close(returnFocus) {
      if (!isOpen) return;
      isOpen = false;
      root.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onOutside, true);
      if (returnFocus) trigger.focus();
    }

    function choose(o) {
      if (!o) return;
      var changed = native.value !== o.value;
      native.value = o.value;
      renderTrigger();
      close(true);
      if (changed) native.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function onOutside(e) {
      if (!root.contains(e.target)) close(false);
    }

    trigger.addEventListener('click', function () { if (isOpen) close(true); else open(); });
    trigger.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });

    search.addEventListener('input', function () { filter(search.value); });
    search.addEventListener('keydown', function (e) {
      var v = visible();
      var i = v.indexOf(active);
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(v[Math.min(v.length - 1, i + 1)] || v[0], true); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(v[Math.max(0, i - 1)] || v[0], true); }
      else if (e.key === 'Home' && !search.value) { e.preventDefault(); setActive(v[0], true); }
      else if (e.key === 'End' && !search.value) { e.preventDefault(); setActive(v[v.length - 1], true); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Tab') { close(false); }
    });

    list.addEventListener('pointermove', function (e) {
      var li = e.target.closest('.kp-select__option');
      if (!li || (active && active.li === li)) return;
      setActive(options.filter(function (o) { return o.li === li; })[0], false);
    });
    list.addEventListener('click', function (e) {
      var li = e.target.closest('.kp-select__option');
      if (li) choose(options.filter(function (o) { return o.li === li; })[0]);
    });
    /* Клик по строке не должен уводить фокус из поиска */
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });

    native.addEventListener('change', renderTrigger);
    if (native.form) native.form.addEventListener('reset', function () { window.setTimeout(renderTrigger, 0); });
    window.addEventListener('resize', function () { if (isOpen) place(false); });

    renderTrigger();
  }

  Array.prototype.forEach.call(document.querySelectorAll('select[data-kp-select]'), enhanceSelect);

  /* ── Форма заявки: состояние отправки ─────────────────────────────── */
  var orderForm = document.querySelector('[data-order-form]');
  if (orderForm) {
    orderForm.addEventListener('submit', function () {
      var btn = orderForm.querySelector('[data-submit-btn]');
      if (!btn) return;
      btn.disabled = true;
      var busy = btn.getAttribute('data-busy-text');
      if (busy) btn.textContent = busy;
    });
  }
})();
