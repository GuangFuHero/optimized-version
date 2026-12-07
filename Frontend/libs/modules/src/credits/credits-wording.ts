// SPDX-License-Identifier: GPL-3.0-only
/** One line of a source's notice, linked as a whole when it has an `href`. */
export interface CreditLine {
  text: string;
  href?: string;
}

export interface CreditSection {
  heading: string;
  lines: readonly CreditLine[];
}

// The words of the credits page, until they are settled. The English notices of the terrain source
// are licence-required and stay as written.
export const CREDITS_WORDING: {
  title: string;
  sections: readonly CreditSection[];
} = {
  title: '地圖資料來源',
  sections: [
    {
      heading: '底圖：OpenStreetMap（經 Protomaps）',
      lines: [
        {
          text: '© OpenStreetMap contributors，資料以 Open Database License（ODbL）授權。',
          href: 'https://www.openstreetmap.org/copyright',
        },
        {
          text: '底圖圖磚由 Protomaps 以 OpenStreetMap 資料製作。',
          href: 'https://protomaps.com',
        },
      ],
    },
    {
      heading: '3D 建物：Overture Maps Foundation',
      lines: [
        {
          text: '© OpenStreetMap contributors, Overture Maps Foundation（ODbL）。',
          href: 'https://docs.overturemaps.org/attribution/',
        },
        {
          text: '部分建物資料來自 Esri Community Maps 與 Google Open Buildings，以 CC BY 4.0 授權。',
        },
      ],
    },
    {
      heading: '縣市界：Overture Maps Foundation',
      lines: [{ text: '臺灣的縣市界來自 OpenStreetMap（ODbL）。' }],
    },
    {
      heading: '地形與等高線：Mapterhorn',
      lines: [
        { text: '內政部地政司 2024 年 20 公尺網格數值地形模型' },
        {
          text: '此開放資料依政府資料開放授權條款 (Open Government Data License) 進行公眾釋出，使用者於遵守本條款各項規定之前提下，得利用之。',
        },
        {
          text: '政府資料開放授權條款：https://data.gov.tw/license',
          href: 'https://data.gov.tw/license',
        },
        {
          text: 'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.',
        },
        {
          text: 'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.',
        },
        {
          text: '地形圖磚由 Mapterhorn 製作。',
          href: 'https://mapterhorn.com',
        },
      ],
    },
    {
      heading: '衛星影像',
      lines: [
        {
          text: '© 內政部國土測繪中心。',
          href: 'https://maps.nlsc.gov.tw/pro/use_clause.jsp',
        },
        {
          text: 'NASA GIBS（HLS）：Contains modified Copernicus Sentinel data。',
          href: 'https://earthdata.nasa.gov/gibs',
        },
      ],
    },
  ],
};
