const puppeteer = require('puppeteer');
const sql = require('mssql/msnodesqlv8');
require('dotenv').config();

const dbConfig = {
  connectionString:
    process.env.DB_CONN_STR ||
    'Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=AdventureWorks2014;Trusted_Connection=yes;',
  requestTimeout: 0,
  connectionTimeout: 30000
};

let poolPromise = null;

function getPool() {
  if (!poolPromise) {
    poolPromise = sql.connect(dbConfig);
  }
  return poolPromise;
}

async function consultarVentas(fechaInicio, fechaFin) {
  console.log(`Conectando y consultando SQL Server (${fechaInicio} al ${fechaFin})...`);
  const pool = await getPool();

  const request = pool.request();
  request.timeout = 0;
  request.input('FechaInicio', sql.Date, fechaInicio);
  request.input('FechaFin', sql.Date, fechaFin);

  const result = await request.query(`
    SELECT
      pc.Name AS Categoria,
      p.Name AS Producto,
      SUM(sod.OrderQty) AS CantidadTotal,
      SUM(sod.LineTotal) AS MontoTotal,
      CAST(SUM(sod.LineTotal) / NULLIF(SUM(sod.OrderQty), 0) AS DECIMAL(18, 2)) AS PrecioPromedio,
      CASE
        WHEN SUM(sod.OrderQty) > 500 THEN 'Alta Venta'
        ELSE 'Baja Venta'
      END AS Clasificacion
    FROM Sales.SalesOrderHeader AS soh WITH (NOLOCK)
    INNER JOIN Sales.SalesOrderDetail AS sod WITH (NOLOCK)
      ON soh.SalesOrderID = sod.SalesOrderID
    INNER JOIN Production.Product AS p WITH (NOLOCK)
      ON sod.ProductID = p.ProductID
    INNER JOIN Production.ProductSubcategory AS ps WITH (NOLOCK)
      ON p.ProductSubcategoryID = ps.ProductSubcategoryID
    INNER JOIN Production.ProductCategory AS pc WITH (NOLOCK)
      ON ps.ProductCategoryID = pc.ProductCategoryID
    WHERE soh.OrderDate >= @FechaInicio
      AND soh.OrderDate < DATEADD(day, 1, @FechaFin)
    GROUP BY
      pc.Name,
      p.Name
    ORDER BY
      pc.Name ASC,
      MontoTotal DESC;
  `);

  console.log(`Filas recibidas: ${result.recordset.length}`);
  return result.recordset;
}

function construirHtml(filas, fechaInicio, fechaFin) {
  const categorias = {};
  let totalGeneral = 0;

  for (const fila of filas) {
    totalGeneral += Number(fila.MontoTotal);
    if (!categorias[fila.Categoria]) {
      categorias[fila.Categoria] = [];
    }
    categorias[fila.Categoria].push(fila);
  }

  let seccionesHtml = '';

  for (const [categoria, productos] of Object.entries(categorias)) {
    const subtotalMonto = productos.reduce((acc, item) => acc + Number(item.MontoTotal), 0);
    const subtotalCantidad = productos.reduce((acc, item) => acc + Number(item.CantidadTotal), 0);

    const filasHtml = productos.map((item) => {
      const esAlta = item.Clasificacion === 'Alta Venta';
      const badgeStyle = esAlta
        ? 'background:#dcfce7;color:#166534;'
        : 'background:#fee2e2;color:#991b1b;';

      return `
        <tr>
          <td>${item.Producto}</td>
          <td style="text-align:right;">${Number(item.CantidadTotal).toLocaleString('en-US')}</td>
          <td style="text-align:right;">$${Number(item.PrecioPromedio).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          <td style="text-align:right;">$${Number(item.MontoTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          <td style="text-align:center;">
            <span style="padding:2px 8px;border-radius:10px;font-size:10px;font-weight:bold;${badgeStyle}">
              ${item.Clasificacion}
            </span>
          </td>
        </tr>
      `;
    }).join('');

    seccionesHtml += `
      <div style="margin-bottom:18px;page-break-inside:avoid;">
        <div style="background:#1e3a8a;color:#ffffff;padding:6px 10px;font-weight:bold;display:flex;justify-content:space-between;">
          <span>Categoría: ${categoria}</span>
          <span>Subtotal: $${subtotalMonto.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr style="background:#e5e7eb;color:#111827;font-size:10px;text-transform:uppercase;">
              <th style="border:1px solid #d1d5db;padding:6px;text-align:left;">Producto</th>
              <th style="border:1px solid #d1d5db;padding:6px;text-align:right;">Cant. Vendida</th>
              <th style="border:1px solid #d1d5db;padding:6px;text-align:right;">Precio Prom.</th>
              <th style="border:1px solid #d1d5db;padding:6px;text-align:right;">Monto Total</th>
              <th style="border:1px solid #d1d5db;padding:6px;text-align:center;">Clasificación</th>
            </tr>
          </thead>
          <tbody>
            ${filasHtml}
            <tr style="background:#eff6ff;font-weight:bold;">
              <td style="border:1px solid #d1d5db;padding:6px;">Total ${categoria}</td>
              <td style="border:1px solid #d1d5db;padding:6px;text-align:right;">${subtotalCantidad.toLocaleString('en-US')}</td>
              <td style="border:1px solid #d1d5db;padding:6px;text-align:right;">-</td>
              <td style="border:1px solid #d1d5db;padding:6px;text-align:right;">$${subtotalMonto.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td style="border:1px solid #d1d5db;padding:6px;"></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  return `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8" />
      <style>
        body {
          font-family: 'Segoe UI', Arial, sans-serif;
          font-size: 11px;
          color: #1f2937;
          margin: 0;
          padding: 0;
        }
        td {
          border: 1px solid #e5e7eb;
          padding: 5px 6px;
        }
        .resumen {
          background: #f3f4f6;
          border-left: 4px solid #1d4ed8;
          padding: 8px 12px;
          margin-bottom: 14px;
          display: flex;
          justify-content: space-between;
        }
      </style>
    </head>
    <body>
      <div class="resumen">
        <div><strong>Rango de fechas (OrderDate):</strong> ${fechaInicio} al ${fechaFin}</div>
        <div><strong>Monto Total General:</strong> $${totalGeneral.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
      </div>
      ${seccionesHtml || '<p>No se encontraron ventas para el rango de fechas indicado.</p>'}
    </body>
    </html>
  `;
}

async function generarPdf(fechaInicio, fechaFin, archivoSalida) {
  const datos = await consultarVentas(fechaInicio, fechaFin);
  console.log(`Construyendo HTML y lanzando Puppeteer para ${archivoSalida}...`);
  const html = construirHtml(datos, fechaInicio, fechaFin);

  const browser = await puppeteer.launch();

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });

    const fechaActual = new Date().toLocaleDateString('es-CR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    const logoSvgBase64 = Buffer.from(`
      <svg xmlns="http://www.w3.org/2000/svg" width="135" height="28" viewBox="0 0 135 28">
        <rect width="135" height="28" rx="4" fill="#1e3a8a"/>
        <text x="8" y="18" font-family="Arial, sans-serif" font-size="11" font-weight="bold" fill="#ffffff">
          ADVENTURE WORKS
        </text>
      </svg>
    `).toString('base64');

    await page.pdf({
      path: archivoSalida,
      format: 'Letter',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `
        <div style="width:100%;font-family:Arial,sans-serif;font-size:9px;padding:0 30px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #cbd5e1;padding-bottom:5px;">
          <img src="data:image/svg+xml;base64,${logoSvgBase64}" style="height:20px;" />
          <strong style="font-size:12px;color:#1e3a8a;">Reporte de Ventas por Producto</strong>
          <span style="color:#475569;">Fecha: ${fechaActual}</span>
        </div>
      `,
      footerTemplate: `
        <div style="width:100%;font-family:Arial,sans-serif;font-size:9px;color:#64748b;padding:0 30px;display:flex;justify-content:space-between;border-top:1px solid #cbd5e1;padding-top:5px;">
          <span>Reporte generado para fines académicos</span>
          <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
        </div>
      `,
      margin: {
        top: '72px',
        bottom: '58px',
        left: '30px',
        right: '30px'
      }
    });

    console.log(`Generado: ${archivoSalida}`);
  } finally {
    await browser.close();
  }
}

(async () => {
  try {
    await generarPdf('2013-01-01', '2013-03-31', 'reporte_ventas_2013_Q1.pdf');
    await generarPdf('2014-01-01', '2014-03-31', 'reporte_ventas_2014_Q1.pdf');
    console.log('Proceso completado con éxito.');
  } catch (error) {
    console.error('Error al generar los reportes:', error);
  } finally {
    await sql.close();
  }
})();