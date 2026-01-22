// This file holds the main code for plugins. Code in this file has access to
// the *figma document* via the figma global object.
// You can access browser APIs in the <script> tag inside "ui.html" which has a
// full browser environment (See https://www.figma.com/plugin-docs/how-plugins-run).

// Helper function to decode base64 (polyfill for environments without atob)
function base64Decode(base64: string): Uint8Array {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let bufferLength = base64.length * 0.75;
  if (base64[base64.length - 1] === '=') {
    bufferLength--;
    if (base64[base64.length - 2] === '=') {
      bufferLength--;
    }
  }
  
  const bytes = new Uint8Array(bufferLength);
  let p = 0;
  
  for (let i = 0; i < base64.length; i += 4) {
    const encoded1 = chars.indexOf(base64[i]);
    const encoded2 = chars.indexOf(base64[i + 1]);
    const encoded3 = chars.indexOf(base64[i + 2]);
    const encoded4 = chars.indexOf(base64[i + 3]);
    
    bytes[p++] = (encoded1 << 2) | (encoded2 >> 4);
    if (encoded3 !== -1) {
      bytes[p++] = ((encoded2 & 15) << 4) | (encoded3 >> 2);
    }
    if (encoded4 !== -1) {
      bytes[p++] = ((encoded3 & 3) << 6) | encoded4;
    }
  }
  
  return bytes;
}

// Helper function to convert string to Uint8Array
function stringToBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i);
  }
  return bytes;
}

// Helper function to fetch image and convert to Uint8Array
async function fetchImageAsBytes(url: string): Promise<Uint8Array> {
  try {
    // Handle data URIs (including SVG data URIs)
    if (url.startsWith('data:')) {
      const base64Match = url.match(/^data:image\/[^;]+;base64,(.+)$/);
      if (base64Match) {
        // Base64 encoded data URI (supports all formats including WebP)
        return base64Decode(base64Match[1]);
      } else {
        // URL-encoded data URI (like SVG)
        const urlMatch = url.match(/^data:image\/[^;]+;charset=utf-8,(.+)$/);
        if (urlMatch) {
          const decoded = decodeURIComponent(urlMatch[1]);
          return stringToBytes(decoded);
        } else {
          // Try to extract data after comma
          const commaIndex = url.indexOf(',');
          if (commaIndex !== -1) {
            const data = url.substring(commaIndex + 1);
            // Try URL decoding first (for SVG)
            try {
              const decoded = decodeURIComponent(data);
              return stringToBytes(decoded);
            } catch {
              // If URL decode fails, treat as base64
              return base64Decode(data);
            }
          }
        }
      }
      throw new Error('Invalid data URI format');
    }
    
    // Handle regular HTTP/HTTPS URLs (supports PNG, JPEG, GIF, WebP, and other formats)
    // Fetch with no-cors mode to handle CORS issues, but this might limit response inspection
    const response = await fetch(url, {
      method: 'GET',
      // Don't set headers that might interfere with image fetching
    });
    
    if (!response.ok) {
      throw new Error(`Failed to fetch image: ${response.status} ${response.statusText}`);
    }
    
    // Get the image bytes - this works for all formats including WebP
    const arrayBuffer = await response.arrayBuffer();
    const imageBytes = new Uint8Array(arrayBuffer);
    
    // Log format detection for debugging (first few bytes identify format)
    if (imageBytes.length > 0) {
      const format = detectImageFormat(imageBytes);
      if (format) {
        console.log(`Detected image format: ${format} for URL: ${url.substring(0, 100)}`);
      }
    }
    
    return imageBytes;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    throw new Error(`Error fetching image from ${url}: ${errorMessage}`);
  }
}

// Helper function to detect image format from bytes
function detectImageFormat(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  
  // Check magic numbers for different formats
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
    return 'PNG';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    return 'JPEG';
  }
  // GIF: 47 49 46 38
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'GIF';
  }
  // WebP: RIFF...WEBP (bytes 0-3: RIFF, bytes 8-11: WEBP)
  if (bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) { // WEBP
    return 'WebP';
  }
  
  return null;
}

// Helper function to calculate dimensions with max height constraint
// Also limits width to avoid Figma's dimension limits (pixel width/height, not just file size)
function calculateDimensions(width: number | null, height: number | null, maxHeight: number = 500): { width: number; height: number } {
  // Default dimensions if not provided
  if (!width || !height) {
    return { width: 400, height: Math.min(400, maxHeight) };
  }
  
  // Figma has limits on image pixel dimensions (typically around 4096px)
  // Use highest possible resolution (up to 3000px) to maintain quality when scaling in Figma
  const maxDimension = 3000; // Highest quality for better scaling, still well within Figma's limits
  const maxWidth = Math.min(maxDimension, maxHeight);
  const maxHeightLimit = Math.min(maxDimension, maxHeight);
  
  // If both dimensions are within limits, use original dimensions
  if (width <= maxWidth && height <= maxHeightLimit) {
    return { width, height };
  }
  
  // Scale down proportionally to fit within limits
  const widthScale = maxWidth / width;
  const heightScale = maxHeightLimit / height;
  const scale = Math.min(widthScale, heightScale); // Use the smaller scale to fit both dimensions
  
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale)
  };
}

// Helper function to create image in Figma
async function createImageNode(imageBytes: Uint8Array, x: number, y: number, name: string): Promise<RectangleNode | null> {
  try {
    // Note: Figma has a file size limit (~4MB), but we'll let Figma throw the error
    // so we can catch it and provide a better message. We're already preferring smaller
    // images from srcset in the UI to avoid this issue.
    
    // Detect format for better error messages and debugging
    const format = detectImageFormat(imageBytes);
    if (format) {
      console.log(`Creating ${format} image: ${name}`);
    }
    
    // Create image from bytes (supports PNG, JPEG, GIF, WebP, and other formats)
    // Figma's createImage should handle WebP, but if it fails, we'll catch and report it
    const image = figma.createImage(imageBytes);
    
    // Create a rectangle to hold the image
    const rect = figma.createRectangle();
    rect.name = name;
    rect.x = x;
    rect.y = y;
    
    // Set the image as fill
    rect.fills = [
      {
        type: 'IMAGE',
        imageHash: image.hash,
        scaleMode: 'FILL'
      }
    ];
    
    return rect;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const format = detectImageFormat(imageBytes);
    
    if (errorMessage.includes('too large') || errorMessage.includes('Image is too large')) {
      console.warn(`Image ${name} (${format || 'unknown format'}) is too large for Figma, skipping`);
      return null;
    }
    
    // Provide more specific error for unsupported formats
    if (format === 'WebP' && (errorMessage.includes('format') || errorMessage.includes('unsupported'))) {
      console.error(`WebP format may not be supported by Figma's createImage API. Error: ${errorMessage}`);
      figma.ui.postMessage({ 
        type: 'status', 
        message: `Warning: WebP image "${name}" may not be supported. Error: ${errorMessage}` 
      });
    } else {
      console.error(`Error creating image node (${format || 'unknown format'}):`, error);
    }
    return null;
  }
}

// Helper function to create text node
function createTextNode(text: string, x: number, y: number, fontSize: number = 16): TextNode {
  const textNode = figma.createText();
  textNode.x = x;
  textNode.y = y;
  textNode.fontSize = fontSize;
  
  // Load a font before setting characters
  // Using a common font that should be available
  figma.loadFontAsync({ family: "Inter", style: "Regular" }).then(() => {
    textNode.characters = text;
  }).catch(() => {
    // Fallback to Roboto if Inter is not available
    figma.loadFontAsync({ family: "Roboto", style: "Regular" }).then(() => {
      textNode.characters = text;
    }).catch(() => {
      // Last resort - try Arial
      figma.loadFontAsync({ family: "Arial", style: "Regular" }).then(() => {
        textNode.characters = text;
      });
    });
  });
  
  return textNode;
}

// Runs this code if the plugin is run in Figma
if (figma.editorType === 'figma') {
  // This shows the HTML page in "ui.html".
  figma.showUI(__html__, { width: 400, height: 500 });

  // Calls to "parent.postMessage" from within the HTML page will trigger this
  // callback. The callback will be passed the "pluginMessage" property of the
  // posted message.
  figma.ui.onmessage = async (msg: {
    type: string;
    texts?: Array<{ text: string; parentTag: string }>;
    images?: Array<{ url: string; alt: string; width: number | null; height: number | null }>;
    svgs?: Array<{ svgString: string; alt: string; width: number | null; height: number | null }>;
  }) => {
    if (msg.type === 'extract-html') {
      // Create a frame (section) to contain all extracted content
      const sectionFrame = figma.createFrame();
      sectionFrame.name = `Section - ${new Date().toLocaleTimeString()}`;
      // Add a light background fill to distinguish from page background
      sectionFrame.fills = [
        {
          type: 'SOLID',
          color: { r: 0.98, g: 0.98, b: 0.98 } // Light gray background
        }
      ];
      sectionFrame.x = 0;
      sectionFrame.y = 0;
      
      const nodes: SceneNode[] = [];
      
      // Grid layout settings
      const gridColWidth = 400; // Width of each column
      const gridRowHeight = 500; // Max height of each row
      const gridSpacing = 20; // Spacing between items
      const maxCols = 4; // Maximum number of columns
      
      // Grid position tracker
      let currentCol = 0;
      let currentRow = 0;
      const rowHeights: number[] = []; // Track height of each row
      
      // Helper function to get grid position
      function getGridPosition(itemWidth: number, itemHeight: number): { x: number; y: number } {
        // Check if current column is full, move to next row
        if (currentCol >= maxCols) {
          currentCol = 0;
          currentRow++;
        }
        
        // Calculate x position
        const x = currentCol * gridColWidth;
        
        // Calculate y position (sum of all previous row heights)
        let y = 0;
        for (let i = 0; i < currentRow; i++) {
          y += (rowHeights[i] || gridRowHeight) + gridSpacing;
        }
        
        // Update row height if this item is taller
        const actualItemHeight = Math.min(itemHeight, gridRowHeight);
        if (!rowHeights[currentRow] || actualItemHeight > rowHeights[currentRow]) {
          rowHeights[currentRow] = actualItemHeight;
        }
        
        // Move to next column
        currentCol++;
        
        return { x, y };
      }
      
      // Process texts
      let textCount = 0;
      if (msg.texts && msg.texts.length > 0) {
        // Load font first
        try {
          await figma.loadFontAsync({ family: "Inter", style: "Regular" });
        } catch {
          try {
            await figma.loadFontAsync({ family: "Roboto", style: "Regular" });
          } catch {
            await figma.loadFontAsync({ family: "Arial", style: "Regular" });
          }
        }
        
        for (const textItem of msg.texts) {
          const textNode = figma.createText();
          textNode.fontSize = 16;
          textNode.name = `Text: ${textItem.text.substring(0, 30)}...`;
          
          // Determine font based on parent tag
          let fontFamily = "Inter";
          let fontStyle = "Regular";
          
          if (textItem.parentTag === 'h1') {
            fontFamily = "Inter";
            fontStyle = "Bold";
            textNode.fontSize = 32;
          } else if (textItem.parentTag === 'h2') {
            fontFamily = "Inter";
            fontStyle = "Bold";
            textNode.fontSize = 24;
          } else if (textItem.parentTag === 'h3') {
            fontFamily = "Inter";
            fontStyle = "Bold";
            textNode.fontSize = 20;
          } else if (textItem.parentTag === 'strong' || textItem.parentTag === 'b') {
            fontStyle = "Bold";
          } else if (textItem.parentTag === 'em' || textItem.parentTag === 'i') {
            fontStyle = "Italic";
          }
          
          try {
            await figma.loadFontAsync({ family: fontFamily, style: fontStyle });
            textNode.characters = textItem.text;
            
            // Set max width to prevent overlapping and enable text wrapping
            const maxTextWidth = gridColWidth;
            textNode.textAutoResize = 'HEIGHT'; // Allow height to grow, width is fixed
            textNode.resize(maxTextWidth, textNode.height); // Set width, height will auto-adjust
            
            // Get grid position (use actual height after resize)
            const pos = getGridPosition(maxTextWidth, textNode.height);
            textNode.x = pos.x;
            textNode.y = pos.y;
            
            sectionFrame.appendChild(textNode);
            nodes.push(textNode);
            textCount++;
          } catch (error) {
            console.error('Error loading font:', error);
            // Try fallback
            try {
              await figma.loadFontAsync({ family: "Arial", style: "Regular" });
              textNode.characters = textItem.text;
              
              // Set max width to prevent overlapping and enable text wrapping
              const maxTextWidth = gridColWidth;
              textNode.textAutoResize = 'HEIGHT'; // Allow height to grow, width is fixed
              textNode.resize(maxTextWidth, textNode.height); // Set width, height will auto-adjust
              
              // Get grid position (use actual height after resize)
              const pos = getGridPosition(maxTextWidth, textNode.height);
              textNode.x = pos.x;
              textNode.y = pos.y;
              
              sectionFrame.appendChild(textNode);
              nodes.push(textNode);
              textCount++;
            } catch {
              // Skip this text if we can't load any font
              console.warn('Could not load font, skipping text');
            }
          }
        }
      }
      
      // Process images
      let imageCount = 0;
      if (msg.images && msg.images.length > 0) {
        for (const imageItem of msg.images) {
          try {
            figma.ui.postMessage({ type: 'status', message: `Fetching image: ${imageItem.alt}` });
            
            // Fetch the image
            const imageBytes = await fetchImageAsBytes(imageItem.url);
            
            // Calculate dimensions with max height constraint (use 3000px max for highest quality)
            // Highest resolution images maintain quality better when scaled in Figma
            const dimensions = calculateDimensions(imageItem.width, imageItem.height, Math.min(gridRowHeight, 3000));
            
            // Get grid position
            const pos = getGridPosition(dimensions.width, dimensions.height);
            
            // Create image in Figma
            const imageNode = await createImageNode(imageBytes, pos.x, pos.y, imageItem.alt);
            
            if (imageNode) {
              imageNode.resize(dimensions.width, dimensions.height);
              
              sectionFrame.appendChild(imageNode);
              nodes.push(imageNode);
              imageCount++;
            } else {
              // Image was too large or failed to create
              figma.ui.postMessage({ 
                type: 'status', 
                message: `Skipped image ${imageItem.alt}: dimensions too large for Figma` 
              });
            }
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('too large') || errorMessage.includes('Image is too large')) {
              figma.ui.postMessage({ 
                type: 'status', 
                message: `Skipped image ${imageItem.alt}: dimensions too large for Figma` 
              });
            } else {
              console.error(`Error processing image ${imageItem.url}:`, error);
            }
            // Continue with next image
          }
        }
      }
      
      // Select all created nodes
      // Process SVGs (convert to vectors)
      let svgCount = 0;
      if (msg.svgs && msg.svgs.length > 0) {
        for (const svgItem of msg.svgs) {
          try {
            figma.ui.postMessage({ type: 'status', message: `Converting SVG to vectors: ${svgItem.alt}` });
            
            // Convert SVG string to vector nodes
            const svgNode = figma.createNodeFromSvg(svgItem.svgString);
            svgNode.name = svgItem.alt;
            
            // Calculate dimensions if provided
            let width = 400;
            let height = 400;
            if (svgItem.width && svgItem.height) {
              const dimensions = calculateDimensions(svgItem.width, svgItem.height, gridRowHeight);
              width = dimensions.width;
              height = dimensions.height;
              svgNode.resize(width, height);
            }
            
            // Get grid position
            const pos = getGridPosition(width, height);
            svgNode.x = pos.x;
            svgNode.y = pos.y;
            
            sectionFrame.appendChild(svgNode);
            nodes.push(svgNode);
            svgCount++;
          } catch (error) {
            console.error(`Error processing SVG ${svgItem.alt}:`, error);
            // Continue with next SVG
          }
        }
      }
      
      // Append the section frame to the page and resize it to fit ALL content
      // Do this AFTER all nodes (texts, images, and SVGs) are processed
      if (nodes.length > 0) {
        // Calculate frame bounds from all nodes
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        
        nodes.forEach(node => {
          // Get actual node dimensions
          const nodeWidth = 'width' in node && typeof node.width === 'number' ? node.width : 0;
          const nodeHeight = 'height' in node && typeof node.height === 'number' ? node.height : 0;
          
          // Calculate bounds
          minX = Math.min(minX, node.x);
          minY = Math.min(minY, node.y);
          maxX = Math.max(maxX, node.x + nodeWidth);
          maxY = Math.max(maxY, node.y + nodeHeight);
        });
        
        // Ensure we have valid bounds
        if (minX === Infinity || minY === Infinity || maxX === -Infinity || maxY === -Infinity) {
          // Fallback: use default bounds if calculation failed
          minX = 0;
          minY = 0;
          maxX = 400;
          maxY = 500;
        }
        
        // Resize frame to fit all content with padding
        const padding = 40;
        const frameWidth = maxX - minX + padding * 2;
        const frameHeight = maxY - minY + padding * 2;
        
        sectionFrame.resize(frameWidth, frameHeight);
        sectionFrame.x = minX - padding;
        sectionFrame.y = minY - padding;
        
        // Adjust all node positions relative to frame
        nodes.forEach(node => {
          node.x -= sectionFrame.x;
          node.y -= sectionFrame.y;
        });
        
        figma.currentPage.appendChild(sectionFrame);
        figma.currentPage.selection = [sectionFrame];
        figma.viewport.scrollAndZoomIntoView([sectionFrame]);
      } else {
        // If no nodes were created, still append the frame (it will be empty)
        figma.currentPage.appendChild(sectionFrame);
      }
      
      // Send completion message back to UI
      figma.ui.postMessage({
        type: 'extraction-complete',
        textCount: textCount,
        imageCount: imageCount,
        svgCount: svgCount
      });
    }

    if (msg.type === 'cancel') {
      figma.closePlugin();
    }
  };
}

// Runs this code if the plugin is run in FigJam
if (figma.editorType === 'figjam') {
  // This shows the HTML page in "ui.html".
  figma.showUI(__html__, { width: 400, height: 500 });

  // Calls to "parent.postMessage" from within the HTML page will trigger this
  // callback. The callback will be passed the "pluginMessage" property of the
  // posted message.
  figma.ui.onmessage = async (msg: {
    type: string;
    texts?: Array<{ text: string; parentTag: string }>;
    images?: Array<{ url: string; alt: string; width: number | null; height: number | null }>;
    svgs?: Array<{ svgString: string; alt: string; width: number | null; height: number | null }>;
  }) => {
    if (msg.type === 'extract-html') {
      // Create a frame (section) to contain all extracted content
      const sectionFrame = figma.createFrame();
      sectionFrame.name = `Section - ${new Date().toLocaleTimeString()}`;
      // Add a light background fill to distinguish from page background
      sectionFrame.fills = [
        {
          type: 'SOLID',
          color: { r: 0.98, g: 0.98, b: 0.98 } // Light gray background
        }
      ];
      sectionFrame.x = 0;
      sectionFrame.y = 0;
      
      const nodes: SceneNode[] = [];
      
      // Grid layout settings
      const gridColWidth = 400; // Width of each column
      const gridRowHeight = 500; // Max height of each row
      const gridSpacing = 20; // Spacing between items
      const maxCols = 4; // Maximum number of columns
      
      // Grid position tracker
      let currentCol = 0;
      let currentRow = 0;
      const rowHeights: number[] = []; // Track height of each row
      
      // Helper function to get grid position
      function getGridPosition(itemWidth: number, itemHeight: number): { x: number; y: number } {
        // Check if current column is full, move to next row
        if (currentCol >= maxCols) {
          currentCol = 0;
          currentRow++;
        }
        
        // Calculate x position with spacing between columns
        const x = currentCol * (gridColWidth + gridSpacing);
        
        // Calculate y position (sum of all previous row heights)
        let y = 0;
        for (let i = 0; i < currentRow; i++) {
          y += (rowHeights[i] || gridRowHeight) + gridSpacing;
        }
        
        // Update row height if this item is taller (use actual height for proper spacing)
        const actualItemHeight = itemHeight; // Use actual height, not capped
        if (!rowHeights[currentRow] || actualItemHeight > rowHeights[currentRow]) {
          rowHeights[currentRow] = actualItemHeight;
        }
        
        // Move to next column
        currentCol++;
        
        return { x, y };
      }
      
      // Process texts - FigJam uses sticky notes or text
      let textCount = 0;
      if (msg.texts && msg.texts.length > 0) {
        try {
          await figma.loadFontAsync({ family: "Inter", style: "Regular" });
        } catch {
          try {
            await figma.loadFontAsync({ family: "Roboto", style: "Regular" });
          } catch {
            await figma.loadFontAsync({ family: "Arial", style: "Regular" });
          }
        }
        
        for (const textItem of msg.texts) {
          const textNode = figma.createText();
          textNode.fontSize = 16;
          textNode.name = `Text: ${textItem.text.substring(0, 30)}...`;
          
          let fontFamily = "Inter";
          let fontStyle = "Regular";
          
          if (textItem.parentTag === 'h1') {
            fontFamily = "Inter";
            fontStyle = "Bold";
            textNode.fontSize = 32;
          } else if (textItem.parentTag === 'h2') {
            fontFamily = "Inter";
            fontStyle = "Bold";
            textNode.fontSize = 24;
          } else if (textItem.parentTag === 'h3') {
            fontFamily = "Inter";
            fontStyle = "Bold";
            textNode.fontSize = 20;
          }
          
          try {
            await figma.loadFontAsync({ family: fontFamily, style: fontStyle });
            textNode.characters = textItem.text;
            
            // Set max width to prevent overlapping and enable text wrapping
            const maxTextWidth = gridColWidth;
            textNode.textAutoResize = 'HEIGHT'; // Allow height to grow, width is fixed
            textNode.resize(maxTextWidth, textNode.height); // Set width, height will auto-adjust
            
            // Get grid position (use actual height after resize)
            const pos = getGridPosition(maxTextWidth, textNode.height);
            textNode.x = pos.x;
            textNode.y = pos.y;
            
            sectionFrame.appendChild(textNode);
            nodes.push(textNode);
            textCount++;
          } catch (error) {
            try {
              await figma.loadFontAsync({ family: "Arial", style: "Regular" });
              textNode.characters = textItem.text;
              
              // Set max width to prevent overlapping and enable text wrapping
              const maxTextWidth = gridColWidth;
              textNode.textAutoResize = 'HEIGHT'; // Allow height to grow, width is fixed
              textNode.resize(maxTextWidth, textNode.height); // Set width, height will auto-adjust
              
              // Get grid position (use actual height after resize)
              const pos = getGridPosition(maxTextWidth, textNode.height);
              textNode.x = pos.x;
              textNode.y = pos.y;
              
              sectionFrame.appendChild(textNode);
              nodes.push(textNode);
              textCount++;
            } catch {
              console.warn('Could not load font, skipping text');
            }
          }
        }
      }
      
      // Process images
      let imageCount = 0;
      if (msg.images && msg.images.length > 0) {
        for (const imageItem of msg.images) {
          try {
            const imageBytes = await fetchImageAsBytes(imageItem.url);
            
            // Calculate dimensions with max height constraint
            const dimensions = calculateDimensions(imageItem.width, imageItem.height, gridRowHeight);
            
            // Get grid position
            const pos = getGridPosition(dimensions.width, dimensions.height);
            
            const imageNode = await createImageNode(imageBytes, pos.x, pos.y, imageItem.alt);
            
            if (imageNode) {
              imageNode.resize(dimensions.width, dimensions.height);
              
              sectionFrame.appendChild(imageNode);
              nodes.push(imageNode);
              imageCount++;
            } else {
              // Image was too large or failed to create
              figma.ui.postMessage({ 
                type: 'status', 
                message: `Skipped image ${imageItem.alt}: file too large for Figma` 
              });
            }
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('too large') || errorMessage.includes('Image is too large')) {
              figma.ui.postMessage({ 
                type: 'status', 
                message: `Skipped image ${imageItem.alt}: file too large for Figma` 
              });
            } else {
              console.error(`Error processing image ${imageItem.url}:`, error);
            }
          }
        }
      }
      
      // Process SVGs (convert to vectors)
      let svgCount = 0;
      if (msg.svgs && msg.svgs.length > 0) {
        for (const svgItem of msg.svgs) {
          try {
            // Convert SVG string to vector nodes
            const svgNode = figma.createNodeFromSvg(svgItem.svgString);
            svgNode.name = svgItem.alt;
            
            // Calculate dimensions if provided
            let width = 400;
            let height = 400;
            if (svgItem.width && svgItem.height) {
              const dimensions = calculateDimensions(svgItem.width, svgItem.height, gridRowHeight);
              width = dimensions.width;
              height = dimensions.height;
              svgNode.resize(width, height);
            }
            
            // Get grid position
            const pos = getGridPosition(width, height);
            svgNode.x = pos.x;
            svgNode.y = pos.y;
            
            sectionFrame.appendChild(svgNode);
            nodes.push(svgNode);
            svgCount++;
          } catch (error) {
            console.error(`Error processing SVG ${svgItem.alt}:`, error);
            // Continue with next SVG
          }
        }
      }
      
      // Append the section frame to the page and resize it to fit ALL content
      // Do this AFTER all nodes (texts, images, and SVGs) are processed
      if (nodes.length > 0) {
        // Calculate frame bounds from all nodes
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        
        nodes.forEach(node => {
          // Get actual node dimensions
          const nodeWidth = 'width' in node && typeof node.width === 'number' ? node.width : 0;
          const nodeHeight = 'height' in node && typeof node.height === 'number' ? node.height : 0;
          
          // Calculate bounds
          minX = Math.min(minX, node.x);
          minY = Math.min(minY, node.y);
          maxX = Math.max(maxX, node.x + nodeWidth);
          maxY = Math.max(maxY, node.y + nodeHeight);
        });
        
        // Ensure we have valid bounds
        if (minX === Infinity || minY === Infinity || maxX === -Infinity || maxY === -Infinity) {
          // Fallback: use default bounds if calculation failed
          minX = 0;
          minY = 0;
          maxX = 400;
          maxY = 500;
        }
        
        // Resize frame to fit all content with padding
        const padding = 40;
        const frameWidth = maxX - minX + padding * 2;
        const frameHeight = maxY - minY + padding * 2;
        
        sectionFrame.resize(frameWidth, frameHeight);
        sectionFrame.x = minX - padding;
        sectionFrame.y = minY - padding;
        
        // Adjust all node positions relative to frame
        nodes.forEach(node => {
          node.x -= sectionFrame.x;
          node.y -= sectionFrame.y;
        });
        
        figma.currentPage.appendChild(sectionFrame);
        figma.currentPage.selection = [sectionFrame];
        figma.viewport.scrollAndZoomIntoView([sectionFrame]);
      } else {
        // If no nodes were created, still append the frame (it will be empty)
        figma.currentPage.appendChild(sectionFrame);
      }
      
      figma.ui.postMessage({
        type: 'extraction-complete',
        textCount: textCount,
        imageCount: imageCount,
        svgCount: svgCount
      });
    }

    if (msg.type === 'cancel') {
      figma.closePlugin();
    }
  };
}
