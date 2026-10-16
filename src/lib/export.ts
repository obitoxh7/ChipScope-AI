import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

export const exportToPDF = async (elementId: string, fileName: string = 'chipscope-evidence.pdf') => {
  const input = document.getElementById(elementId);
  if (!input) throw new Error('Evidence export view is not loaded');

  try {
    const canvas = await html2canvas(input, {
      scale: 2,
      backgroundColor: '#030711',
      logging: false,
      onclone: (clonedDoc: Document, clonedElement: HTMLElement) => {
        const sanitizeCSSString = (str: string) => {
            let res = str;
            const functions = ['oklch(', 'oklab(', 'color-mix('];
            for (const fn of functions) {
                let attempts = 0;
                while (res.includes(fn) && attempts < 10000) {
                    attempts++;
                    const start = res.indexOf(fn);
                    let parens = 0;
                    let end = start;
                    for (let i = start; i < res.length; i++) {
                        if (res[i] === '(') parens++;
                        if (res[i] === ')') {
                            parens--;
                            if (parens === 0) {
                                end = i;
                                break;
                            }
                        }
                    }
                    if (end > start) {
                        const propStart = res.lastIndexOf(':', start);
                        const propName = propStart >= 0 ? res.substring(Math.max(0, propStart - 25), propStart).toLowerCase() : '';
                        let fallback = '#0ea5e9';
                        if (propName.includes('background')) fallback = '#0f172a';
                        else if (propName.includes('border') || propName.includes('outline')) fallback = '#1e293b';
                        else if (propName.includes('shadow')) fallback = 'transparent';

                        res = res.substring(0, start) + fallback + res.substring(end + 1);
                    } else {
                        res = res.replace(fn, 'rgb(');
                    }
                }
            }
            return res;
        };

        // 1. Process all inline styles of cloned elements
        const clonedElements = clonedElement.querySelectorAll('*');
        for (let i = 0; i < clonedElements.length; i++) {
            const el = clonedElements[i] as HTMLElement;
            if (el.style && el.style.cssText) {
                const sanitized = sanitizeCSSString(el.style.cssText);
                if (sanitized !== el.style.cssText) {
                    el.style.cssText = sanitized;
                }
            }
            // Sanitize svg stops
            if (el.tagName.toLowerCase() === 'stop') {
                const sc = el.getAttribute('stop-color');
                if (sc && (sc.includes('oklch') || sc.includes('oklab'))) {
                    el.setAttribute('stop-color', '#0ea5e9');
                }
            }
        }

        if (clonedElement.style && clonedElement.style.cssText) {
            clonedElement.style.cssText = sanitizeCSSString(clonedElement.style.cssText);
        }

        // 2. Process all <style> tags
        const styles = clonedDoc.querySelectorAll('style');
        styles.forEach(s => {
            s.innerHTML = sanitizeCSSString(s.innerHTML);
        });

        // 3. Process all <link> tags
        const links = clonedDoc.querySelectorAll('link[rel="stylesheet"]');
        links.forEach(link => {
            try {
                const href = (link as HTMLLinkElement).href;
                for (let i = 0; i < document.styleSheets.length; i++) {
                    const ss = document.styleSheets[i];
                    if (ss.href === href) {
                        let cssText = '';
                        try {
                            for (let j = 0; j < ss.cssRules.length; j++) {
                                cssText += ss.cssRules[j].cssText + '\n';
                            }
                        } catch (e) {
                            // DOMException for cross-origin rules
                        }
                        if (cssText) {
                            const newStyle = clonedDoc.createElement('style');
                            newStyle.innerHTML = sanitizeCSSString(cssText);
                            link.parentNode?.replaceChild(newStyle, link);
                        }
                        break;
                    }
                }
            } catch (e) {
                console.warn("Could not inline stylesheet", e);
            }
        });
      }
    });
    
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'px',
      format: [canvas.width, canvas.height]
    });

    pdf.setProperties({ title: 'ChipScope engineering evidence snapshot', subject: 'Report evidence and heuristic interpretation; not validated chip signoff' });
    pdf.addImage(imgData, 'PNG', 0, 0, canvas.width, canvas.height);
    pdf.save(fileName);
  } catch (error) {
    console.warn('PDF Export Error:', error);
    throw error;
  }
};
