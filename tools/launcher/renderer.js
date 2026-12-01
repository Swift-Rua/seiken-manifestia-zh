(function installSeikenChinese(translations, glossary, textureMarks, generatedArt) {
  'use strict';

  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const eastAsianText = /[\u3040-\u30ff\u3400-\u9fff]/;
  const separators = /(\r\n|\n|[【】♪☆★]|<\/?[a-zA-Z][^>]*>|\[[a-zA-Z][^\]]*\]|[0-9]+(?:[.][0-9]+)?)/;
  const { createHash } = require('crypto');
  const localized = new Map();

  function exact(text) {
    if (has(glossary, text)) return glossary[text];
    if (!eastAsianText.test(text)) return text;
    if (localized.has(text)) return localized.get(text);
    const key = createHash('sha256').update(text).digest('hex').slice(0, 24);
    const value = has(translations, key) ? translations[key] : text;
    if (localized.size >= 4096) localized.clear();
    localized.set(text, value);
    return value;
  }

  function lookup(text) {
    const full = exact(text);
    if (full !== text) return full;
    const trimmed = text.trim();
    if (!trimmed || trimmed === text) return text;
    const value = exact(trimmed);
    const start = text.indexOf(trimmed);
    return text.slice(0, start) + value + text.slice(start + trimmed.length);
  }

  window.seikenZhText = function localizeText(text) {
    if (typeof text !== 'string') return text;
    const exact = lookup(text);
    if (exact !== text || !eastAsianText.test(text)) return exact;
    return text.split(separators).map((part, index) => index % 2 ? part : lookup(part)).join('');
  };

  function canvas(width, height) {
    const element = document.createElement('canvas');
    element.width = width;
    element.height = height;
    return element;
  }

  function eraseText(context, area, mode) {
    const [x, y, width, height] = area;
    if (mode === 'clear') {
      context.clearRect(x, y, width, height);
      return;
    }
    // Sample both edges of the letter strip so gradients and transparency survive the overlay.
    const horizontal = mode === 'horizontal' || (mode === 'auto' && height > width);
    const across = horizontal ? width : height;
    const along = horizontal ? height : width;
    const [top, bottom] = horizontal
      ? [context.getImageData(x - 1, y, 1, height), context.getImageData(x + width, y, 1, height)]
      : [context.getImageData(x, y - 1, width, 1), context.getImageData(x, y + height, width, 1)];
    const pixels = context.createImageData(width, height);
    for (let line = 0; line < across; line++) {
      const fraction = (line + 1) / (across + 1);
      for (let point = 0; point < along; point++) {
        const destination = 4 * (horizontal ? point * width + line : line * width + point);
        for (let channel = 0; channel < 4; channel++) {
          const offset = point * 4 + channel;
          pixels.data[destination + channel] = top.data[offset] * (1 - fraction) + bottom.data[offset] * fraction;
        }
      }
    }
    context.putImageData(pixels, x, y);
  }

  function paintText(context, mark) {
    const { area, text, color = '#fff', stroke = '#1d1b1a', erase = 'auto', vertical = false } = mark;
    const [x, y, width, height] = area;
    if (mark.panel) {
      context.save();
      context.fillStyle = mark.panel;
      context.fillRect(x, y, width, height);
      if (mark.panelBorder) {
        context.strokeStyle = mark.panelBorder;
        context.lineWidth = Math.max(1, height / 28);
        context.strokeRect(x + 1, y + 1, width - 2, height - 2);
      }
      context.restore();
    } else {
      eraseText(context, area, erase);
    }
    const lines = vertical ? Array.from(text.replace(/\s/g, '')) : text.split('\n');
    const lineHeight = height / lines.length;
    const size = Math.min(mark.size || lineHeight * 0.91, lineHeight * 0.96, (width - 2) * 1.2);
    context.save();
    context.beginPath();
    context.rect(x, y, width, height);
    context.clip();
    context.font = `bold ${size}px "Microsoft YaHei UI", sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.lineWidth = Math.max(0.8, size * 0.13);
    context.strokeStyle = stroke;
    context.fillStyle = color;
    for (let line = 0; line < lines.length; line++) {
      const value = lines[line];
      const maximum = width - Math.max(2, context.lineWidth * 2);
      const baseline = y + lineHeight * (line + 0.53);
      if (stroke !== 'transparent') context.strokeText(value, x + width / 2, baseline, maximum);
      context.fillText(value, x + width / 2, baseline, maximum);
    }
    context.restore();
  }

  function repaintFrame(context, mark) {
    if (!mark.frame) {
      paintText(context, mark);
      return;
    }
    const [x, y, w, h, rotated] = mark.frame;
    if (!rotated) {
      const [left, top, width, height] = mark.area;
      paintText(context, { ...mark, area: [x + left, y + top, width, height] });
      return;
    }
    const frame = canvas(w, h);
    const layer = frame.getContext('2d');
    layer.setTransform(0, -1, 1, 0, 0, h);
    layer.drawImage(context.canvas, x, y, h, w, 0, 0, h, w);
    layer.resetTransform();
    paintText(layer, mark);
    context.save();
    context.clearRect(x, y, h, w);
    context.translate(x + h, y);
    context.rotate(Math.PI / 2);
    context.drawImage(frame, 0, 0);
    context.restore();
  }

  function loadSprite(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not decode localized sprite'));
      image.src = source;
    });
  }

  function replaceSprite(context, frame, sprite) {
    const [x, y, width, height, rotated] = frame;
    context.save();
    if (rotated) {
      context.clearRect(x, y, height, width);
      context.translate(x + height, y);
      context.rotate(Math.PI / 2);
    } else {
      context.clearRect(x, y, width, height);
      context.translate(x, y);
    }
    context.drawImage(sprite, 0, 0);
    context.restore();
  }

  function renderTexture(name, image, sprites) {
    try {
      const painted = canvas(image.width, image.height);
      const context = painted.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      for (const mark of textureMarks[name] || []) repaintFrame(context, mark);
      for (const { frame, sprite } of sprites) replaceSprite(context, frame, sprite);
      return painted;
    } catch (error) {
      console.warn('Seiken Chinese texture:', name, error);
      return image;
    }
  }

  window.seikenZhTexture = function localizeTexture(url, image, finish) {
    const name = url.split('?')[0].split(/[\\/]/).pop();
    if (!has(generatedArt, name)) {
      finish(has(textureMarks, name) ? renderTexture(name, image, []) : image);
      return;
    }
    Promise.all(generatedArt[name].map(async ({ frame, source }) => {
      try {
        return { frame, sprite: await loadSprite(source) };
      } catch (error) {
        console.warn('Seiken Chinese sprite:', name, frame, error);
        return null;
      }
    })).then(sprites => finish(renderTexture(name, image, sprites.filter(Boolean))));
  };
})(__SEIKEN_TRANSLATIONS__, __SEIKEN_GLOSSARY__, __SEIKEN_TEXTURES__, __SEIKEN_SPRITES__);
