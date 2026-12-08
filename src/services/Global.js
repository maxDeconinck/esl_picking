import Picking from "../models/Picking.js";
import Minew from "../services/Minew.js";
import Device from "../models/Device.js";
import DolibarrAPI from "../services/DolibarrAPI.js";
class Global {

  /**
   * 
   * @param {*} line 
   * @param {*} device 
   * @returns {Promise<Array|boolean>} Retourne un tableau d'étiquettes à faire clignoter ou false s'il n'y en a aucune à faire clignoter
    * Règles métiers pour déterminer quelle étiquette faire clignoter lorsqu'on a plusieurs étiquettes associées à un même produit :
    * 1. On cherche l'emplacement le plus ancien et on vérifie si il a assez de quantité pour couvrir la quantité à prélever. Si oui, on prend l'étiquette associée à cet emplacement.
    * 2. Si aucun emplacement n'a assez de quantité, on ne fait clignoter aucune étiquette (on retourne false) car cela signifie que le stock est insuffisant pour prélever la quantité demandée.
  */

  static async getDeviceToBlink(line, device) {
    if(device.length == 1) {
      // On a qu'un seul device associé, on le prend directement
      return device;
    } else if (device.length > 1) {
      // Si on a plusieurs devices associés, on applique les règles métiers pour choisir lequel allumer
      
      // Règle 1 : On cherche l'emplacement le plus ancien et on vérifie si il a assez de quantité
      if(line.stock_locations && line.stock_locations.length > 0) {
        // On verifie que chaque emplacement a bien une date d'entrée en stock avant de trier sinon on lui affecte la date du jour
        line.stock_locations.forEach(s => {
          if(!s.lot_date) {
            s.lot_date = new Date().toISOString();
          }
        });

        // Trier les emplacements par date d'entrée en stock (du plus ancien au plus récent)
        const sortedStock = line.stock_locations.sort((a, b) => new Date(a.lot_date) - new Date(b.lot_date));
      
        for(const stock of sortedStock) {
          const needed = (stock.batch_qty !== undefined && stock.batch_qty !== null) ? stock.batch_qty : stock.stock_qty;
          if(needed >= line.quantity) {
            // On trouve un emplacement qui a assez de quantité, on cherche le device associé à cet emplacement
            const deviceForLocation = device.find(d => d.emplacement === stock.warehouse_ref);
            if(deviceForLocation) {
              return [deviceForLocation]; // On retourne le device associé à cet emplacement
            }
          } else {
            console.log(`Stock insuffisant pour le produit ${line.fk_product} à l'emplacement ${stock.warehouse_ref}`, { stock: line.stock_locations, stock });          console.log(`Stock insuffisant pour le produit ${line.fk_product} à l'emplacement ${stock.warehouse_ref}`, { stock: line.stock_locations, stock });
          }
        }
      }
    }
    return false;
  }

  /**
   * 
   * @param {*} pickingId 
   * @param {*} line 
   * @param {*} element 
   * @param {*} stock 
   * @returns {Promise<void>} Préparer les données pour l'étiquette ESL et mettre à jour le picking en base de données
   */
  static async prepareESL(pickingId, line, element, stock, complementInformation = '') {
    let lotNumber = stock[0].batch_number || "N/A";
    let stockDisplay = line.quantity;
    if(stock.length > 0 && stock[0].batch_qty !== undefined && stock[0].batch_qty !== null) {
      stockDisplay += ' / ' + stock[0].batch_qty;
    }

    if(element.emplacement && element.emplacement.includes('FU.') && complementInformation) {
      // Il faut afficher le nombre de maillon et de brin dans la quantité à prélevé pour les produits de type câble (FU.)
      // Exemple contenu : 93 maillons pour une longueur de 1,62 m par brin de chaine
      let maillons = complementInformation.match(/(\d+)\s*maillons/i);
      let longueursBrin = complementInformation.match(/longueur\s*de\s*([\d.,]+)\s*m/i);
      
      if(maillons !== null && longueursBrin !== null) {
        stockDisplay = `${maillons[1]}*${longueursBrin[1]} x${line.nb_chaine}`; // Affichage du nombre de maillons et de brins à prélever
      }
    }

    if(element.serial === 'serial') {
      if(line.quantity == 1 ){
        lotNumber = stock[0].batch_number; // Si la quantité à prélever est de 1, on affiche le numéro de série complet
      } else {
        // Si le produit est en mode "serial", on n'affiche pas le numéro de lot mais les numéros de séries des produits à la place
        lotNumber = await Global.formatLots(stock.map(s => s.batch_number));
        // On garde uniquement le nombre de numéro de série égal à la quantité demandée (ex : si on doit prélever 2 produits identiques avec les numéros de série "1234" et "5678", on affiche "1234 | 5678" sur l'étiquette)
        lotNumber = lotNumber.slice(0, line.quantity);

        // Convertion en string si lotNumber est un tableau (cas où il y a plusieurs numéros de série à afficher), en séparant les numéros de série par " | "
        if(Array.isArray(lotNumber)) {
          lotNumber = lotNumber.join(" | ");
        }
      }
    }

    // Ajouter la ligne de détail au picking
    await Picking.addDetail({
      fk_picking: pickingId,
      fk_product: line.fk_product,
      product_ref: line.product_details.ref,
      product_name: line.product_details.label,
      emplacement: element.emplacement,
      fk_batch: null,
      batch_number: lotNumber,
      fk_warehouse: stock[0].warehouse_id,
      qty_demandee: line.quantity,
      ordre: null
    });

    // Generate data for the tag
    setTimeout(async () => {
      await Minew.picking({
        mac: element.mac,
        productId: line.fk_product + '-' + element.emplacement, // On peut ajouter l'emplacement pour différencier les produits s'il y en a plusieurs
        lot: lotNumber,
        name: line.product_details.label,
        quantity: line.quantity,
        emplacement: element.emplacement,
        stock: stockDisplay, // Afficher la quantité demandée / quantité totale disponible
        ref: line.product_details.ref,
        mode: 'A prélever',
        price: line.product_details.price,
        qrcode: `https://erp.materiel-levage.com/product/stock/product.php?id=${line.fk_product}&id_entrepot=${stock[0].warehouse_id}&action=correction&pdluoid=${stock[0].batch_id}&token=minewStock&batch_number=${stock[0].batch_number}`,
        color: 7,
        total: 900,
        interval: 800,
        period : 600,
      });
    }, 100 * Math.floor(Math.random() * (25 - 6 + 1) + 9)); // Délai aléatoire entre 900 et 2500 ms pour éviter de saturer le réseau si plusieurs étiquettes doivent être mises à jour en même temps

    // Passer l'étiquette en mode picking
    await Device.update(element.id, { mode: 0 });
  }

  /**
   * 
   * @param {*} batches 
   * @returns {Promise<Array>} Formater les numéros de lots pour n'afficher que les 4 derniers chiffres, en ajoutant des lettres si nécessaire pour différencier les doublons
   * Règles métiers pour formater les numéros de lots :
   * 1. Par défaut, on affiche les 4 derniers chiffres du numéro de lot.
   * 2. Si plusieurs lots ont les mêmes 4 derniers chiffres, on ajoute les lettres précédant ces chiffres pour différencier les lots.
   *    Par exemple, si on a les lots "ABC1234" et "DEF1234", on affichera "ABC1234" et "DEF1234" au lieu de "1234" pour les deux.
   * 3. Si un lot n'a pas de lettres précédant les 4 derniers chiffres, on l'affiche tel quel (ex : "1234").
   * 4. Si un lot a moins de 4 caractères, on affiche le lot entier (ex : "123").
   * 5. Si un lot est vide ou null, on affiche "N/A".
   */
  static async formatLots(batches) {

    const base = batches.map(b => ({
      full: b,
      short: b.slice(-4)
    }));

    const counts = {};
    base.forEach(b => {
      counts[b.short] = (counts[b.short] || 0) + 1;
    });

    base.forEach(b => {
      if (counts[b.short] > 1) {
        const letters = b.full.match(/[A-Z]+/g)?.pop() || '';
        b.short = `${letters}${b.short}`;
      }
    });

    return base.map(b => b.short);
  }

  /** 
   * 
   * Refresh ESL
  **/

  static async refreshESL(deviceId) {
    const device = await Device.findById(deviceId);

    if (!device) {
      return ({ error: "Device not found" });
    }

    if (!device.mac) {
      return ({ error: "Device has no MAC address" });
    }

    if (!device.fk_product && device.emplacement) {
      await Minew.addGoodsToStore({
        productId: 'temp-' + device.emplacement,
        emplacement: device.emplacement
      });

      // On associe à l'étiquette le template "no_product" pour indiquer qu'aucun produit n'est associé à l'étiquette et on arrête le processus de mise à jour de l'affichage
      await Minew.changeTagDisplay(device.mac, {
        mode: "no_product",
        idData: 'temp-' + device.emplacement // On utilise un identifiant temporaire pour que Minew puisse faire le lien entre les données et l'étiquette
      });

      return ({ error: "Device is not associated with any product" });
    }

    if(!device.emplacement) {
      await Minew.addGoodsToStore({
        productId: 'temp-' + device.mac.slice(-5), // On utilise les 4 derniers caractères de l'adresse MAC pour créer un identifiant temporaire unique
        ref: device.mac.slice(-5),
      });
      await Minew.changeTagDisplay(device.mac, {
        mode: "no_data",
        idData: 'temp-' + device.mac.slice(-5)
      });

      return ({ error: "Device has no associated emplacement" });
    }

    // On récupère les dernières informations du produit associé à l'étiquette depuis Dolibarr
    const product = await DolibarrAPI.getProduct(device.fk_product);
    const stock = await DolibarrAPI.getDataByEmplacement(device.emplacement);

    if (!stock || stock.length === 0) {
      return ({ error: "Stock information not found for the associated product and location" });
    }

    if (!product) {
      return ({ error: "Associated product not found" });
    }

    // On prépare les informations à afficher sur l'étiquette 
    let stockToDisplay = stock[0].batch_number === '' ? stock[0].stock_reel : stock[0].stock_total;
    if(stockToDisplay && stockToDisplay % 1 !== 0) {
      stockToDisplay = stockToDisplay.toFixed(2); // Afficher 2 décimales si la quantité n'est pas un entier
    }

    // Si le produit n'a pu de stock disponible, on la dissocie l'étiquette du produit
    if(stockToDisplay === 0) {
      await Minew.addGoodsToStore({
        productId: 'temp-' + device.emplacement,
        emplacement: device.emplacement
      });

      // On associe à l'étiquette le template "no_product" pour indiquer qu'aucun produit n'est associé à l'étiquette et on arrête le processus de mise à jour de l'affichage
      await Minew.changeTagDisplay(device.mac, {
        mode: "no_product",
        idData: 'temp-' + device.emplacement // On utilise un identifiant temporaire pour que Minew puisse faire le lien entre les données et l'étiquette
      });

      return ({ error: "Device is not associated with any product" });

      console.log(`⚠️ Device ${device.id} (${device.mac}) has no stock available, resetting display to no_product mode`);

      return ({ error: "Device is not associated with any product" });
    }

    let numLot = stock[0].batch_number || "N/A";
    if(device.serial === 'serial'){
      numLot = ''; // Si le produit est en mode "serial", on n'affiche pas le numéro de lot mais les numéros de séries des produits à la place
      // Si le produit est en mode "serial", on affiche les numéro de séries des produits à la place du numéro de lot
      numLot = await this.formatLots(stock.map(s => s.batch_number));
      // Convertion en string si numLot est un tableau (cas où il y a plusieurs numéros de série à afficher), en séparant les numéros de série par " | "
      if(Array.isArray(numLot)) {
        numLot = numLot.join(" | ");
      }
    }

    await Minew.addGoodsToStore({
      productId: device.fk_product + '-' + device.emplacement, // On peut ajouter l'emplacement pour différencier les produits s'il y en a plusieurs
      lot: numLot,
      name: product.label,
      quantity: 0,
      emplacement: device.emplacement,
      stock: stockToDisplay,
      ref: product.ref,
      mode: 'Disponible',
      price: product.price,
      qrcode: `https://erp.materiel-levage.com/product/stock/product.php?id=${device.fk_product}&id_entrepot=${stock[0].warehouse_id}&action=correction&pdluoid=${stock[0].batch_id}&token=minewStock&batch_number=${stock[0].batch_number}`,
    });

    setTimeout(async () => {
      await Minew.changeTagDisplay(device.mac, {
        mode: "inventory",
        idData: device.fk_product + '-' + device.emplacement // On utilise le même identifiant que pour addGoodsToStore pour que Minew puisse faire le lien entre les données et l'étiquette
      });
    }, 5000); // On attend 5 secondes pour être sûr que les données ont été ajoutées dans Minew avant d'envoyer la commande d'affichage

    return { success: true };
  }

  static async getBatteryStatusGlobal() {
    try {
      const status = await Minew.getBatteryStatusGlobal();
      return { status: status };
    } catch (error) {
      return { error: error.message || "Failed to get global ESL battery status" };
    }
  }

  static async checkESLBatteryStatus() {
    try {
      const lowBatteryDevices = [];
      const size = 100;
      for (let number = 1; ; number++) {
        const result = await Minew.searchDevice({ number, size });
        if (result.error) {
          throw new Error(result.error);
        }

        const page = result.data;
        if (Number(page?.code) !== 200) {
          throw new Error(page?.msg || "Minew device search failed");
        }
        const devices = page.items;
        if (!Array.isArray(devices)) {
          throw new Error("Unexpected Minew device list response");
        }

        lowBatteryDevices.push(...devices.filter(device => {
          const battery = device.battery;
          if (typeof battery !== "number" && typeof battery !== "string") return false;
          if (typeof battery === "string" && battery.trim() === "") return false;
          const level = Number(battery);
          return Number.isFinite(level) && level >= 0 && level < 10;
        }));

        if (page.isMore !== undefined && page.isMore !== null) {
          if (Number(page.isMore) === 0) break;
        } else if (Number(page.totalPage) > 0) {
          if (number >= Number(page.totalPage)) break;
        } else {
          throw new Error("Missing Minew pagination information");
        }
        if (devices.length === 0) {
          throw new Error("Minew returned an empty page with more pages remaining");
        }
      }
      const devicesWithLocation = [];
      for (const device of lowBatteryDevices) {
        const localDevice = device.mac ? await Device.findByMac(device.mac) : null;
        devicesWithLocation.push({
          id: localDevice?.id ?? null,
          mac: device.mac,
          emplacement: localDevice?.emplacement ?? null,
          battery: Number(device.battery)
        });
      }
      return devicesWithLocation;
    } catch (error) {
      return { error: error.message || "Failed to check ESL battery status" };
    }
  }
}

export default Global;