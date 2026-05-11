export type BackgroundMode = 'white' | 'black' | 'transparent';

export function getPDFViewerHTML(backgroundColor: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 100%;
      height: 100%;
      background: ${backgroundColor};
      overflow: auto;
      -webkit-overflow-scrolling: touch;
      touch-action: pan-x pan-y;
    }
    #scroll-wrapper {
      width: 100%;
      height: 100%;
      overflow: auto;
      -webkit-overflow-scrolling: touch;
    }
    #container {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 8px 0 80px 0;
      min-width: 100%;
    }
    .page-wrapper {
      position: relative;
      margin: 4px 0;
      background: #fff;
      box-shadow: 0 1px 10px rgba(0,0,0,0.35);
    }
    .page-wrapper.bg-black {
      background: #000;
      box-shadow: 0 1px 10px rgba(255,255,255,0.08);
    }
    .page-wrapper.bg-transparent {
      background: repeating-conic-gradient(#808080 0% 25%, #c0c0c0 0% 50%) 50% / 16px 16px;
      box-shadow: 0 1px 10px rgba(0,0,0,0.35);
    }
    .page-wrapper canvas {
      display: block;
    }
    .text-layer {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      overflow: hidden;
      opacity: 0.25;
      line-height: 1.0;
    }
    .text-layer > span {
      color: transparent;
      position: absolute;
      white-space: pre;
      transform-origin: 0% 0%;
      cursor: text;
    }
    .text-layer.translate-overlay {
      opacity: 1 !important;
    }
    /* 不透明マスク: キャンバスに焼かれた原文の上に翻訳を重ねても読めるようにする */
    .text-layer.translate-overlay > span {
      color: #141414;
      background-color: #ffffff;
      padding: 2px 5px 3px 5px;
      border-radius: 3px;
      text-shadow: none;
      -webkit-box-decoration-break: clone;
      box-decoration-break: clone;
    }
    .page-wrapper.bg-black .text-layer.translate-overlay > span {
      color: #f0f0f0;
      background-color: #0d0d0d;
    }
    .page-wrapper.bg-transparent .text-layer.translate-overlay > span {
      color: #141414;
      background-color: rgba(252, 252, 252, 0.98);
    }
    .text-layer ::selection {
      background: rgba(0, 100, 200, 0.3);
    }
    #status {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      color: #7D8590;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 15px;
      text-align: center;
    }
    body.bg-mode-black {
      background: #000 !important;
    }
    body.bg-mode-black #scroll-wrapper {
      background: #000;
    }
    body.bg-mode-transparent {
      background: #444 !important;
    }
    body.bg-mode-transparent #scroll-wrapper {
      background: #444;
    }
    body.bg-mode-white {
      background: ${backgroundColor} !important;
    }
    body.bg-mode-white #scroll-wrapper {
      background: ${backgroundColor};
    }
  </style>
</head>
<body class="bg-mode-white">
  <div id="status">PDF\u8aad\u307f\u8fbc\u307f\u4e2d...</div>
  <div id="scroll-wrapper">
    <div id="container"></div>
  </div>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></scr` + `ipt>
  <script>
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

    var pdfDoc = null;
    var currentScale = 1;
    var currentPage = 1;
    var totalPages = 0;
    var bgMode = 'white';
    var cmykEnabled = false;
    var translateOverlayActive = false;
    var translatedOverlayByPage = {};

    function sRGBtoLinear(c) {
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    function linearToSRGB(c) {
      return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1.0 / 2.4) - 0.055;
    }

    function applyCMYKSimulation(imageData) {
      var data = imageData.data;
      var len = data.length;
      for (var i = 0; i < len; i += 4) {
        var alpha = data[i + 3];
        if (alpha === 0) continue;

        var sr = data[i] / 255;
        var sg = data[i + 1] / 255;
        var sb = data[i + 2] / 255;

        var r = sRGBtoLinear(sr);
        var g = sRGBtoLinear(sg);
        var b = sRGBtoLinear(sb);

        var k = 1 - Math.max(r, g, b);
        var c = k < 1 ? (1 - r - k) / (1 - k) : 0;
        var m = k < 1 ? (1 - g - k) / (1 - k) : 0;
        var y = k < 1 ? (1 - b - k) / (1 - k) : 0;

        var dotGain = 0.12;
        c = c + dotGain * c * (1 - c);
        m = m + dotGain * m * (1 - m);
        y = y + dotGain * y * (1 - y);
        k = k + (dotGain * 0.8) * k * (1 - k);

        c = Math.min(1, Math.max(0, c));
        m = Math.min(1, Math.max(0, m));
        y = Math.min(1, Math.max(0, y));
        k = Math.min(1, Math.max(0, k));

        var nr = (1 - c) * (1 - k);
        var ng = (1 - m) * (1 - k);
        var nb = (1 - y) * (1 - k);

        var bpc = 0.003;
        nr = bpc + nr * (1 - bpc);
        ng = bpc + ng * (1 - bpc);
        nb = bpc + nb * (1 - bpc);

        nr = linearToSRGB(Math.min(1, Math.max(0, nr)));
        ng = linearToSRGB(Math.min(1, Math.max(0, ng)));
        nb = linearToSRGB(Math.min(1, Math.max(0, nb)));

        data[i] = Math.round(nr * 255);
        data[i + 1] = Math.round(ng * 255);
        data[i + 2] = Math.round(nb * 255);
      }
      return imageData;
    }

    function send(msg) {
      try {
        var str = JSON.stringify(msg);
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(str);
        } else {
          window.parent.postMessage(str, '*');
        }
      } catch(e) {}
    }

    function getWebViewDPR() {
      return window.devicePixelRatio || 1;
    }

    function onMsg(event) {
      try {
        var data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!data || !data.type) return;
        switch(data.type) {
          case 'loadPDF': loadPDF(data.base64); break;
          case 'setScale': applyScale(data.scale); break;
          case 'fitWidth': doFitWidth(); break;
          case 'goToPage': goToPage(data.page); break;
          case 'setBackground': setBackground(data.mode); break;
          case 'setCMYK': setCMYK(data.enabled); break;
          case 'setActualSize': doSetActualSize(data.ppi); break;
          case 'extractAllText': extractAllTextSequential(); break;
          case 'requestTextItemsForTranslation': requestTextItemsForTranslationAsync(); break;
          case 'setTranslationOverlay':
            translatedOverlayByPage[data.page] = data.strings;
            translateOverlayActive = data.active !== false;
            renderCurrentPage();
            break;
          case 'clearTranslationOverlay':
            translatedOverlayByPage = {};
            translateOverlayActive = false;
            renderCurrentPage();
            break;
        }
      } catch(e) {}
    }

    window.addEventListener('message', onMsg);
    document.addEventListener('message', onMsg);

    send({ type: 'ready', devicePixelRatio: getWebViewDPR() });

    function setBackground(mode) {
      bgMode = mode;
      document.body.className = 'bg-mode-' + mode;
      if (pdfDoc) renderCurrentPage();
    }

    function setCMYK(enabled) {
      cmykEnabled = enabled;
      if (pdfDoc) renderCurrentPage();
    }

    async function loadPDF(b64) {
      document.getElementById('status').textContent = 'レンダリング中...';
      try {
        var raw = atob(b64);
        var arr = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
        pdfDoc = await pdfjsLib.getDocument({
          data: arr,
          cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/standard_fonts/',
          disableFontFace: false,
          enableXfa: true,
        }).promise;
        translatedOverlayByPage = {};
        translateOverlayActive = false;
        totalPages = pdfDoc.numPages;
        var page1 = await pdfDoc.getPage(1);
        var vp = page1.getViewport({ scale: 1 });
        var cw = window.innerWidth - 16;
        currentScale = cw / vp.width;
        currentPage = 1;
        send({
          type: 'pdfInfo',
          numPages: pdfDoc.numPages,
          pageWidth: vp.width,
          pageHeight: vp.height,
          fitWidthScale: currentScale,
          currentScale: currentScale,
          currentPage: 1
        });
        await renderCurrentPage();
        document.getElementById('status').style.display = 'none';
      } catch(e) {
        document.getElementById('status').textContent = 'エラー: ' + e.message;
        send({ type: 'error', message: e.message });
      }
    }

    var actualSizeScaleValue = null;

    function applyScale(s) {
      currentScale = s;
      renderCurrentPage();
      send({ type: 'scaleChanged', scale: s });
    }

    function doSetActualSize(ppi) {
      var dpr = getWebViewDPR();
      var scale = ppi / dpr / 72;
      actualSizeScaleValue = scale;
      console.log('[WebView] actualSize: ppi=' + ppi + ' dpr=' + dpr + ' scale=' + scale);
      currentScale = scale;
      renderCurrentPage();
      send({ type: 'actualSizeApplied', scale: scale, dpr: dpr, ppi: ppi });
    }

    async function doFitWidth() {
      if (!pdfDoc) return;
      var page = await pdfDoc.getPage(currentPage);
      var vp = page.getViewport({ scale: 1 });
      var cw = window.innerWidth - 16;
      currentScale = cw / vp.width;
      renderCurrentPage();
      send({ type: 'scaleChanged', scale: currentScale });
    }

    function goToPage(pageNum) {
      if (!pdfDoc || pageNum < 1 || pageNum > totalPages) return;
      currentPage = pageNum;
      var wrapper = document.getElementById('scroll-wrapper');
      wrapper.scrollTop = 0;
      wrapper.scrollLeft = 0;
      renderCurrentPage();
      send({ type: 'pageChanged', page: currentPage, totalPages: totalPages });
    }

    async function renderCurrentPage() {
      if (!pdfDoc) return;
      var container = document.getElementById('container');
      container.innerHTML = '';
      var page = await pdfDoc.getPage(currentPage);
      var viewport = page.getViewport({ scale: currentScale });

      var wrapper = document.createElement('div');
      wrapper.className = 'page-wrapper';
      if (bgMode === 'black') wrapper.classList.add('bg-black');
      else if (bgMode === 'transparent') wrapper.classList.add('bg-transparent');
      wrapper.style.width = Math.floor(viewport.width) + 'px';
      wrapper.style.height = Math.floor(viewport.height) + 'px';

      var canvas = document.createElement('canvas');
      var pr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * pr);
      canvas.height = Math.floor(viewport.height * pr);
      canvas.style.width = Math.floor(viewport.width) + 'px';
      canvas.style.height = Math.floor(viewport.height) + 'px';
      wrapper.appendChild(canvas);

      var ctx = canvas.getContext('2d');
      ctx.setTransform(pr, 0, 0, pr, 0, 0);

      var needsTransparentBg = (bgMode === 'black' || bgMode === 'transparent');

      if (needsTransparentBg) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvasContext: ctx,
          viewport: viewport,
          background: 'rgba(0,0,0,0)',
        }).promise;

        var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        var pxData = imgData.data;
        for (var pi = 0; pi < pxData.length; pi += 4) {
          var pr2 = pxData[pi], pg = pxData[pi+1], pb = pxData[pi+2], pa = pxData[pi+3];
          if (pa > 0 && pr2 > 250 && pg > 250 && pb > 250) {
            pxData[pi+3] = 0;
          }
          else if (pa > 0 && pr2 > 240 && pg > 240 && pb > 240) {
            var whiteness = Math.min(pr2, pg, pb);
            var fadeStart = 240;
            if (whiteness > fadeStart) {
              var fade = (whiteness - fadeStart) / (255 - fadeStart);
              pxData[pi+3] = Math.round(pa * (1 - fade));
            }
          }
        }
        ctx.putImageData(imgData, 0, 0);
      } else {
        await page.render({
          canvasContext: ctx,
          viewport: viewport,
        }).promise;
      }

      if (cmykEnabled) {
        var cmykData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        applyCMYKSimulation(cmykData);
        ctx.putImageData(cmykData, 0, 0);
      }

      var textContent = await page.getTextContent();
      var textLayer = document.createElement('div');
      textLayer.className = 'text-layer';
      textLayer.style.width = Math.floor(viewport.width) + 'px';
      textLayer.style.height = Math.floor(viewport.height) + 'px';

      var overlayArr = translateOverlayActive ? translatedOverlayByPage[currentPage] : null;
      var nItems = textContent.items.length;
      if (overlayArr && overlayArr.length !== nItems) {
        var fixed = overlayArr.slice(0, nItems);
        while (fixed.length < nItems) fixed.push('');
        overlayArr = fixed;
        translatedOverlayByPage[currentPage] = fixed;
      }
      var hasVisibleOverlay = !!(translateOverlayActive && overlayArr && overlayArr.some(function(s) { return s && String(s).trim(); }));
      if (hasVisibleOverlay) {
        textLayer.classList.add('translate-overlay');
      }

      textContent.items.forEach(function(item, idx) {
        var rawOrig = (item.str != null) ? String(item.str) : '';
        var rawOverlay = (overlayArr && overlayArr[idx] != null) ? String(overlayArr[idx]) : '';
        var displayStr;
        var maskOnly = false;
        if (hasVisibleOverlay) {
          if (rawOverlay.trim()) {
            displayStr = rawOverlay;
          } else if (rawOrig.trim()) {
            displayStr = '\u00a0';
            maskOnly = true;
          } else {
            return;
          }
        } else {
          displayStr = rawOrig;
          if (!displayStr) return;
        }

        var tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        var span = document.createElement('span');
        span.textContent = displayStr;
        var fontHeight = Math.sqrt(tx[2] * tx[2] + tx[3] * tx[3]);
        var angle = Math.atan2(tx[1], tx[0]);
        span.style.fontSize = fontHeight + 'px';
        span.style.fontFamily = item.fontName ? item.fontName : 'sans-serif';
        span.style.left = tx[4] + 'px';
        span.style.top = (tx[5] - fontHeight) + 'px';
        if (maskOnly) {
          span.style.color = 'transparent';
        }
        if (Math.abs(angle) > 0.01) {
          span.style.transform = 'rotate(' + angle + 'rad)';
        }
        var widthSource = item;
        var wForLayout = widthSource.width > 0 ? widthSource.width * currentScale : 0;
        var strForWidth = (hasVisibleOverlay && !maskOnly) ? displayStr : rawOrig;
        if (wForLayout > 0 && strForWidth.length > 0) {
          span.style.letterSpacing = '0px';
          span.style.width = wForLayout + 'px';
          span.style.display = 'inline-block';
        } else if (maskOnly && wForLayout > 0) {
          span.style.width = wForLayout + 'px';
          span.style.display = 'inline-block';
          span.style.minHeight = fontHeight + 'px';
        }
        textLayer.appendChild(span);
      });

      wrapper.appendChild(textLayer);
      container.appendChild(wrapper);

      var scrollWrapper = document.getElementById('scroll-wrapper');
      if (viewport.width > scrollWrapper.clientWidth) {
        container.style.width = Math.floor(viewport.width) + 'px';
      } else {
        container.style.width = '100%';
      }

      send({ type: 'renderComplete', scale: currentScale, page: currentPage, totalPages: totalPages });
    }

    async function extractAllTextSequential() {
      if (!pdfDoc || totalPages < 1) {
        send({ type: 'extractError', message: 'PDFが読み込まれていません' });
        return;
      }
      try {
        for (var p = 1; p <= totalPages; p++) {
          var pg = await pdfDoc.getPage(p);
          var tc = await pg.getTextContent();
          var parts = [];
          for (var k = 0; k < tc.items.length; k++) {
            var it = tc.items[k];
            if (it.str) parts.push(it.str);
          }
          var pageText = parts.join(' ').replace(/\\s+/g, ' ').trim();
          send({ type: 'extractPage', page: p, totalPages: totalPages, text: pageText });
        }
        send({ type: 'extractComplete', totalPages: totalPages });
      } catch (ex) {
        send({ type: 'extractError', message: String(ex && ex.message ? ex.message : ex) });
      }
    }

    async function requestTextItemsForTranslationAsync() {
      if (!pdfDoc || totalPages < 1) {
        send({ type: 'textItemsTranslationError', message: 'PDFが読み込まれていません' });
        return;
      }
      try {
        var page = await pdfDoc.getPage(currentPage);
        var tc = await page.getTextContent();
        var texts = [];
        for (var k = 0; k < tc.items.length; k++) {
          var it = tc.items[k];
          texts.push((it.str != null) ? String(it.str) : '');
        }
        send({ type: 'textItemsForTranslation', page: currentPage, strings: texts });
      } catch (ex) {
        send({ type: 'textItemsTranslationError', message: String(ex && ex.message ? ex.message : ex) });
      }
    }
  </scr` + `ipt>
</body>
</html>`;
}
