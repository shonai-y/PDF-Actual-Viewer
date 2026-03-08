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
  </style>
</head>
<body>
  <div id="status">PDF読み込み中...</div>
  <div id="scroll-wrapper">
    <div id="container"></div>
  </div>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"><\/script>
  <script>
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

    var pdfDoc = null;
    var currentScale = 1;
    var currentPage = 1;
    var totalPages = 0;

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

    function onMsg(event) {
      try {
        var data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!data || !data.type) return;
        switch(data.type) {
          case 'loadPDF': loadPDF(data.base64); break;
          case 'setScale': applyScale(data.scale); break;
          case 'fitWidth': doFitWidth(); break;
          case 'goToPage': goToPage(data.page); break;
        }
      } catch(e) {}
    }

    window.addEventListener('message', onMsg);
    document.addEventListener('message', onMsg);

    send({ type: 'ready' });

    async function loadPDF(b64) {
      document.getElementById('status').textContent = 'レンダリング中...';
      try {
        var raw = atob(b64);
        var arr = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
        pdfDoc = await pdfjsLib.getDocument({ data: arr }).promise;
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

    function applyScale(s) {
      currentScale = s;
      renderCurrentPage();
      send({ type: 'scaleChanged', scale: s });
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
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;

      var textContent = await page.getTextContent();
      var textLayer = document.createElement('div');
      textLayer.className = 'text-layer';
      textLayer.style.width = Math.floor(viewport.width) + 'px';
      textLayer.style.height = Math.floor(viewport.height) + 'px';

      textContent.items.forEach(function(item) {
        if (!item.str) return;
        var tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        var span = document.createElement('span');
        span.textContent = item.str;
        var fontHeight = Math.sqrt(tx[2] * tx[2] + tx[3] * tx[3]);
        var angle = Math.atan2(tx[1], tx[0]);
        span.style.fontSize = fontHeight + 'px';
        span.style.fontFamily = item.fontName ? item.fontName : 'sans-serif';
        span.style.left = tx[4] + 'px';
        span.style.top = (tx[5] - fontHeight) + 'px';
        if (Math.abs(angle) > 0.01) {
          span.style.transform = 'rotate(' + angle + 'rad)';
        }
        if (item.width > 0 && item.str.length > 0) {
          var actualWidth = item.width * currentScale;
          span.style.letterSpacing = '0px';
          span.style.width = actualWidth + 'px';
          span.style.display = 'inline-block';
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
  <\/script>
</body>
</html>`;
}
