import type { TargetLanguage } from '../state/types';

/**
 * Deterministic offline fallback translations for built-in pins (upgraded live via /api/text-translate $0.00).
 * Split into its own module so initial English cold boot keeps index.js lean (<220 kB raw).
 */
export const OFFLINE_TRANSLATIONS: Record<string, Partial<Record<TargetLanguage, string>>> = {
  'noaa-charge': {
    es: 'Las corrientes ascendentes separan cristales de hielo positivos arriba y carga negativa densa en la base de la nube.',
    ko: '상승 기류가 구름 상단의 양전하 빙정과 구름 바닥의 강한 음전하 층을 분리합니다.',
    fr: 'Les courants ascendants séparent les cristaux positifs au sommet et la charge négative à la base du nuage.',
    zh: '上升气流将云顶的正电冰晶与云底密集的负电荷层分离开来。',
  },
  'noaa-leader': {
    es: 'La carga negativa desciende hacia el suelo en ramificaciones rápidas antes de encontrarse con un trazador ascendente.',
    ko: '음전하가 가지 모양으로 지면을 향해 단계적으로 하강하며 상승 선도 방전과 연결됩니다.',
    fr: 'La charge négative descend par paliers ramifiés vers le sol avant de rejoindre un traceur ascendant.',
    zh: '负电荷以分叉阶梯形式快速向地面推进，并与地面向上的先导汇合。',
  },
  'noaa-ground': {
    es: 'La corriente de tierra se irradia desde el punto de impacto, haciendo peligroso el suelo húmedo lejos del rayo.',
    ko: '낙뢰 지점에서 대지 전류가 사방으로 퍼져나가, 젖은 지면은 직접 타격 지점 밖에서도 위험합니다.',
    fr: 'Le courant de sol rayonne depuis le point d’impact, rendant le sol humide dangereux bien au-delà de l’éclair.',
    zh: '雷击后接地电流沿地表向外扩散，使落雷点之外的潮湿地面同样危险。',
  },
  'noaa-shelter': {
    es: 'Evite pabellones abiertos y árboles; entre en un edificio cerrado y confíe en alertas visuales o vibratorias de la NOAA.',
    ko: '개방된 정자나 나무를 피하고 밀폐된 건물 안으로 대피해 시각 점멸·진동 NOAA 기상 경보를 확인하세요.',
    fr: 'Évitez les abris ouverts et les arbres ; réfugiez-vous dans un bâtiment fermé avec des alertes visuelles NOAA.',
    zh: '远离敞开式凉亭和树木，进入封闭建筑并依靠视觉闪光或震动 NOAA 警报。',
  },
  'noaa-return-stroke': {
    es: 'Cuando el trazador alcanza una descarga ascendente, la descarga de retorno calienta el aire a treinta mil kelvin y produce el trueno.',
    ko: '선도 방전이 상승 스트리머와 연결되면 밝은 귀환 뇌격이 공기를 3만 켈빈까지 가열하며 천둥 충격파를 만듭니다.',
    fr: 'Lorsque le traceur rejoint un arc ascendant, la décharge de retour chauffe l’air à trente mille kelvins et crée le tonnerre.',
    zh: '当阶梯先导与上升先导接通时，强烈的回击将空气加热至三万开尔文并产生雷声冲击波。',
  },
  'noaa-conduit': {
    es: 'Dentro de un edificio cerrado, manténgase alejado de tuberías metálicas, dispositivos con cable y muros de hormigón que conducen corriente.',
    ko: '밀폐된 건물 안에서는 접지 전류가 흐를 수 있는 금속 배관, 유선 기기, 콘크리트 벽에서 떨어져 있어야 합니다.',
    fr: 'Dans un bâtiment fermé, éloignez-vous des conduites métalliques, appareils filaires et murs en béton conducteurs.',
    zh: '在封闭建筑内应远离金属水管、有线电器和可能传导接地电流的混凝土墙面。',
  },
  'ww-oval': {
    es: 'Las ventanas curvas del sur iluminan la Oficina Oval y mantienen líneas de visión claras sobre el escritorio Resolute.',
    ko: '남쪽 곡면 창문이 오벌 오피스를 비추어 레졸루트 책상 너머로도 시야가 막힘없이 트입니다.',
    fr: 'Les fenêtres courbes au sud éclairent le Bureau ovale en préservant une ligne de vue claire.',
    zh: '南侧弧形窗照亮椭圆形办公室，保持坚毅桌周围清晰的视觉交流视线。',
  },
  'ww-cabinet': {
    es: 'En la Sala del Gabinete, los intérpretes de ASL se ubican frente al personal sordo para ofrecer acceso visual sin obstáculos.',
    ko: '내각 회의실에서는 수어 통역사가 농인 참여자 맞은편에 자리해 막힘없는 시각 접근을 보장합니다.',
    fr: 'Dans la salle du Cabinet, les interprètes ASL font face aux participants sourds pour une visibilité directe.',
    zh: '在内阁会议室中，手语译员面向听障与会者就座，确保无遮挡的视觉沟通。',
  },
  'ww-roosevelt': {
    es: 'En la recepción central junto a la Sala Roosevelt, Leah Katz-Hernandez dio la bienvenida a los visitantes en ASL.',
    ko: '루스벨트 룸 옆 중앙 안내 데스크에서 레아 카츠-에르난데스가 수어로 방문객을 맞이했습니다.',
    fr: 'À la réception centrale près de la salle Roosevelt, Leah Katz-Hernandez accueillait les visiteurs en ASL.',
    zh: '在罗斯福厅旁的中央接待台，莉亚·卡茨-埃尔南德斯曾用手语迎接来访者。',
  },
  'ww-press': {
    es: 'La Sala de Prensa encuadra el podio y al intérprete de ASL juntos para que la comunidad sorda siga las noticias en vivo.',
    ko: '브리핑룸은 연단과 수어 통역사를 한 화면에 담아 농인 시청자가 실시간 발표를 함께 볼 수 있게 합니다.',
    fr: 'La salle de presse cadre le pupitre et l’interprète ASL ensemble pour un accès en direct.',
    zh: '新闻简报室将讲台与手语译员同框呈现，方便听障观众实时观看国家简报。',
  },
  'ada-speech': {
    es: 'El 13 de julio de 1990, el senador Tom Harkin habló en ASL en el Senado para que su hermano sordo Frank lo entendiera directamente.',
    ko: '1990년 7월 13일 톰 하킨 상원의원은 농인 형 프랭크가 직접 볼 수 있도록 상원 본회의에서 수어로 연설했습니다.',
    fr: 'Le 13 juillet 1990, le sénateur Tom Harkin a signé au Sénat afin que son frère sourd Frank comprenne directement.',
    zh: '1990年7月13日，汤姆·哈金参议员在参议院用手语演讲，让听障哥哥弗兰克直接看懂。',
  },
  'ada-title2': {
    es: 'El Título II de la ADA exige a las agencias públicas garantizar una comunicación eficaz mediante intérpretes y subtítulos.',
    ko: 'ADA 제2장은 주 및 지방 공공기관이 전문 수어 통역과 자막으로 동등한 의사소통을 보장하도록 규정합니다.',
    fr: 'Le Titre II de l’ADA oblige les organismes publics à garantir une communication efficace par interprètes et sous-titres.',
    zh: '《美国残疾人法》第二章要求州和地方公共机构通过合格译员和字幕保障有效沟通。',
  },
  'ada-title3': {
    es: 'El Título III de la ADA garantiza acceso físico y visual en museos, teatros y espacios públicos.',
    ko: 'ADA 제3장은 박물관, 극장, 공공시설 전반의 물리적·시각적 언어 접근권을 보장합니다.',
    fr: 'Le Titre III de l’ADA garantit l’accès physique et linguistique dans les musées et lieux publics.',
    zh: '《美国残疾人法》第三章保障博物馆、剧院及各类公共场所的无障碍与视觉语言获取。',
  },
  'ada-primary': {
    es: 'Las entidades públicas deben dar consideración prioritaria al recurso solicitado por la persona sorda y sus acompañantes.',
    ko: '공공기관은 농인 당사자와 동반자가 요청한 의사소통 보조 수단을 최우선으로 존중해야 합니다.',
    fr: 'Les organismes publics doivent accorder une considération prioritaire au moyen demandé par la personne sourde.',
    zh: '公共机构必须优先考虑听障人士及其陪同人员所选择的辅助沟通方式。',
  },
  'jwst-primary': {
    es: 'Dieciocho segmentos hexagonales de berilio recubiertos de oro captan luz infrarroja tenue de galaxias tempranas.',
    ko: '미세한 금으로 코팅된 18개의 육각형 베릴륨 주경 세그먼트가 초기 은하의 희미한 적외선 빛을 모읍니다.',
    fr: 'Dix-huit segments hexagonaux en béryllium doré captent la faible lumière infrarouge des galaxies primitives.',
    zh: '十八块镀金六边形铍主镜片段汇聚来自早期星系的微弱红外星光。',
  },
  'jwst-secondary': {
    es: 'Tres puntales compuestos sostienen el espejo secundario convexo al frente y redirigen la luz infrarroja hacia la óptica posterior.',
    ko: '세 개의 탄소복합재 지지대가 볼록 부경을 전방에 고정해 집광된 적외선을 후방 광학계로 반사합니다.',
    fr: 'Trois mâts composites maintiennent le miroir secondaire convexe à l’avant pour renvoyer la lumière vers l’optique arrière.',
    zh: '三根碳复合支架将凸面副镜固定在前方，把汇聚的红外光反射回后部光学系统。',
  },
  'jwst-aos': {
    es: 'Detrás del espejo primario, el subsistema óptico posterior dirige la luz a instrumentos criogénicos cerca de cuarenta kelvin.',
    ko: '주경 뒤쪽의 후방 광학계가 약 40켈빈으로 냉각된 극저온 관측 기기로 빛을 정밀하게 전달합니다.',
    fr: 'Derrière le miroir primaire, l’optique arrière dirige la lumière vers des instruments cryogéniques proches de quarante kelvins.',
    zh: '主镜后方的后部光学子系统将光线引导至工作在约40开尔文的低温科学仪器。',
  },
  'jwst-sunshield': {
    es: 'Cinco membranas tensadas de Kapton bloquean el calor solar y reducen la temperatura de trescientos ochenta kelvin al frío criogénico.',
    ko: '팽팽하게 펼쳐진 5겹 캡톤 차양막이 태양열을 차단해 380켈빈의 열기를 극저온 수준으로 낮춥니다.',
    fr: 'Cinq membranes de Kapton tendues bloquent la chaleur solaire, abaissant la température de trois cent quatre-vingts kelvins au froid cryogénique.',
    zh: '五层张紧的聚酰亚胺遮阳膜阻挡太阳热量，使温度从380开尔文降至极低温。',
  },
  'dna-helicase': {
    es: 'La ADN helicasa rompe los puentes de hidrógeno entre bases complementarias y abre la doble hélice en una horquilla de replicación.',
    ko: 'DNA 헬리카아제가 상보적 염기 사이의 수소 결합을 끊어 이중 나선을 Y자형 복제 분기점으로 엽니다.',
    fr: 'L’hélicase rompt les liaisons hydrogène entre bases complémentaires pour ouvrir la double hélice en fourche de réplication.',
    zh: 'DNA解旋酶断开互补碱基间的氢键，将双螺旋解开成Y形复制叉。',
  },
  'dna-leading': {
    es: 'La ADN polimerasa tres avanza de forma continua sobre la cadena líder sintetizando una hebra complementaria de cinco prima a tres prima.',
    ko: 'DNA 중합효소 III가 선도 가닥 주형을 따라 5말단에서 3말단 방향으로 연속적인 상보 가닥을 합성합니다.',
    fr: 'L’ADN polymérase trois progresse en continu sur le brin conducteur de cinq prime vers trois prime.',
    zh: 'DNA聚合酶III沿前导链模板平滑移动，沿5端到3端方向连续合成互补链。',
  },
  'dna-lagging': {
    es: 'Como la cadena rezagada es antiparalela, la ARN primasa inicia fragmentos cortos de Okazaki que se sintetizan hacia atrás.',
    ko: '지연 가닥은 역평행 구조이므로 RNA 프라이마아제가 짧은 오카자키 절편을 복제 분기점 반대 방향으로 합성합니다.',
    fr: 'Le brin tardif étant antiparallèle, l’ARN primase amorce de courts fragments d’Okazaki synthétisés en sens inverse.',
    zh: '由于后随链呈反向平行排列，RNA引物酶在远离复制叉的方向分段起始冈崎片段合成。',
  },
  'dna-ligase': {
    es: 'Cuando los cebadores de ARN se reemplazan por nucleótidos de ADN, la ADN ligasa sella las muescas del esqueleto en una hebra continua.',
    ko: 'RNA 프라이머가 DNA 뉴클레오타이드로 교체된 뒤 DNA 리가아제가 당-인산 골격의 틈을 이어 완전한 가닥을 완성합니다.',
    fr: 'Une fois les amorces d’ARN remplacées par de l’ADN, l’ADN ligase soude les coupures du squelette en un brin intact.',
    zh: '当RNA引物被DNA核苷酸替换后，DNA连接酶封闭剩余的糖磷酸骨架缺口，形成完整链条。',
  },
};
