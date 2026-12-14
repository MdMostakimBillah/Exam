"use client";

import * as React from "react";
import {
  OMR_A4_H_MM,
  OMR_A4_W_MM,
  OMR_BENGALI_QUESTION_NUMS,
  OMR_INK,
  OMR_OFFSET_X,
  OMR_OFFSET_Y,
  OMR_PINK,
  OMR_RED,
  OMR_REF_H,
  OMR_REF_W,
  OMR_SECTION1_INFO_BOXES,
  OMR_SECTION1_INFO_Y1,
  OMR_SECTION1_INFO_Y2,
  OMR_SECTION2_INFO_BOXES,
  OMR_SECTION2_INFO_Y1,
  OMR_SECTION2_INFO_Y2,
  OMR_TIMING_GROUPS,
  OMR_UNIFORM_SCALE,
  fitCodeDigits,
  formatSerialDigits,
  type OmrInfoBoxSpec,
  type OmrSheetView,
} from "@/lib/omr/omr-spec";

const FONT_BN =
  "'Noto Serif Bengali', 'Hind Siliguri', 'Noto Sans Bengali', 'Kalpurush', serif";
const FONT_NUM = "Arial, Helvetica, sans-serif";

function Box({
  x1,
  y1,
  x2,
  y2,
  fill,
  stroke = OMR_RED,
  children,
  style,
}: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  fill?: boolean;
  stroke?: string;
  children?: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={{
        position: "absolute",
        left: `${x1}px`,
        top: `${y1}px`,
        width: `${x2 - x1}px`,
        height: `${y2 - y1}px`,
        border: `1.5px solid ${stroke}`,
        background: fill ? OMR_PINK : undefined,
        boxSizing: "border-box",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Label({
  cx,
  cy,
  text,
  size = 17,
  bold = true,
  underline = false,
  vertical = false,
  font = FONT_BN,
}: {
  cx: number;
  cy: number;
  text: string;
  size?: number;
  bold?: boolean;
  underline?: boolean;
  vertical?: boolean;
  font?: string;
}) {
  const lines = text.split("\n");
  return (
    <div
      style={{
        position: "absolute",
        left: `${cx}px`,
        top: `${cy}px`,
        transform: vertical
          ? "translate(-50%, -50%) rotate(180deg)"
          : "translate(-50%, -50%)",
        writingMode: vertical ? "vertical-rl" : undefined,
        whiteSpace: "nowrap",
        textAlign: "center",
        lineHeight: 1.25,
        fontSize: `${size}px`,
        fontWeight: bold ? 700 : 400,
        fontFamily: font,
        color: OMR_INK,
        textDecoration: underline ? "underline" : undefined,
      }}
    >
      {lines.map((line, i) => (
        <React.Fragment key={i}>
          {i > 0 && <br />}
          {line}
        </React.Fragment>
      ))}
    </div>
  );
}

function BubbleCol({
  cx,
  w,
  p,
  y0,
  from,
  to,
  shade,
  markedDigit,
}: {
  cx: number;
  w: number;
  p: number;
  y0: number;
  from: number;
  to: number;
  shade: boolean | ((idx: number) => boolean);
  markedDigit?: string;
}) {
  const items: React.ReactNode[] = [];
  for (let d = from; d <= to; d++) {
    const idx = d - from;
    const y = y0 + p * idx;
    const isShaded = typeof shade === "function" ? shade(idx) : shade;
    const isFilled =
      markedDigit !== undefined && markedDigit !== "" && Number(markedDigit) === d;
    items.push(
      <React.Fragment key={d}>
        <Box
          x1={cx - w / 2}
          y1={y - p / 2}
          x2={cx + w / 2}
          y2={y + p / 2}
          fill={isShaded}
        />
        <div
          style={{
            position: "absolute",
            left: `${cx - 8.5}px`,
            top: `${y - 8.5}px`,
            width: "17px",
            height: "17px",
            border: `1.3px solid ${isFilled ? OMR_INK : OMR_RED}`,
            borderRadius: "50%",
            background: isFilled ? OMR_INK : "#ffffff",
            color: isFilled ? "#ffffff" : OMR_RED,
            font: `11px/14px ${FONT_NUM}`,
            textAlign: "center",
            boxSizing: "border-box",
          }}
        >
          {isFilled ? "" : d}
        </div>
      </React.Fragment>
    );
  }
  return <>{items}</>;
}

function TimingBox({
  y1,
  y2,
  dx,
  my,
}: {
  y1: number;
  y2: number;
  dx: number;
  my: number;
}) {
  const els: React.ReactNode[] = [];
  OMR_TIMING_GROUPS.forEach(([x0, pattern], gIdx) => {
    let x = x0 + dx;
    for (let k = 0; k < pattern.length; k++) {
      const ch = pattern[k];
      if (ch === "■") {
        els.push(
          <div
            key={`${gIdx}-${k}`}
            style={{
              position: "absolute",
              left: `${x}px`,
              top: `${my - 6}px`,
              width: "17px",
              height: "12px",
              background: OMR_INK,
            }}
          />
        );
        x += 18;
      } else if (ch === "○") {
        els.push(
          <div
            key={`${gIdx}-${k}`}
            style={{
              position: "absolute",
              left: `${x}px`,
              top: `${my - 7}px`,
              width: "15px",
              height: "15px",
              border: `1.5px solid ${OMR_INK}`,
              borderRadius: "50%",
              boxSizing: "border-box",
            }}
          />
        );
        x += 17;
      } else {
        x += 10;
      }
    }
  });
  return (
    <>
      <Box x1={188} y1={y1} x2={1180} y2={y2} />
      <Label cx={684} cy={y1 + 12} text="এই বক্সের মধ্যে কোনো দাগ দেয়া যাবে না" size={14} />
      {els}
    </>
  );
}

function InfoBoxesRow({
  view,
  boxes,
  y1,
  y2,
}: {
  view: OmrSheetView;
  boxes: readonly OmrInfoBoxSpec[];
  y1: number;
  y2: number;
}) {
  const h = y2 - y1;
  return (
    <>
      {boxes.map((spec) => {
        const val = (view[spec.field] || "").trim();
        return (
          <div
            key={spec.field}
            style={{
              position: "absolute",
              left: `${spec.x1}px`,
              top: `${y1}px`,
              width: `${spec.x2 - spec.x1}px`,
              height: `${h}px`,
              border: `1.6px solid ${OMR_RED}`,
              boxSizing: "border-box",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "0 10px",
              fontFamily: FONT_BN,
              color: OMR_INK,
            }}
          >
            <span
              style={{
                fontWeight: 700,
                fontSize: "16px",
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              {spec.label}
            </span>
            <span
              style={{
                flex: 1,
                minWidth: 0,
                height: "22px",
                borderBottom: "1.5px dotted #333333",
                display: "flex",
                alignItems: "flex-end",
                paddingLeft: "3px",
                paddingBottom: "2px",
                fontWeight: 700,
                fontSize: "14px",
                lineHeight: 1.1,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {val}
            </span>
          </div>
        );
      })}
    </>
  );
}

function SerialBoxes({
  digits,
  y1,
  y2,
}: {
  digits: string[];
  y1: number;
  y2: number;
}) {
  const cy = (y1 + y2) / 2;
  return (
    <>
      {digits.map((d, i) => {
        const x = 913 + i * 33.8;
        const isMiddle = i >= 2 && i <= 4;
        return (
          <React.Fragment key={`${y1}-${i}`}>
            <Box
              x1={x}
              y1={y1}
              x2={x + 33.8}
              y2={y2}
              stroke="#dd3333"
              style={isMiddle ? { background: "#fde8e8" } : undefined}
            />
            <Label cx={x + 17} cy={cy + 0.5} text={d} size={15} bold={isMiddle} font={FONT_NUM} />
          </React.Fragment>
        );
      })}
    </>
  );
}

function Titles({ cx, y, view }: { cx: number; y: number; view: OmrSheetView }) {
  return (
    <>
      <Label cx={cx} cy={y} text={view.title1} size={22} />
      <Label cx={cx} cy={y + 34} text={view.title2} size={20} />
      <Label cx={cx} cy={y + 68} text={view.title3} size={21} />
    </>
  );
}

function QrBlock({
  x,
  y,
  sz,
  qrDataUrl,
}: {
  x: number;
  y: number;
  sz: number;
  qrDataUrl?: string;
}) {
  return qrDataUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={qrDataUrl}
      alt="QR"
      style={{
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: `${sz}px`,
        height: `${sz}px`,
        display: "block",
      }}
    />
  ) : (
    <Box x1={x} y1={y} x2={x + sz} y2={y + sz} stroke={OMR_INK} />
  );
}

function FiducialX({ x, y }: { x: number; y: number }) {
  return (
    <div
      style={{
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: "26px",
        height: "26px",
        border: `2.5px solid ${OMR_INK}`,
        borderRadius: "50%",
        font: `700 20px/20px ${FONT_NUM}`,
        textAlign: "center",
        color: OMR_INK,
        transform: "translate(-50%, -50%)",
        boxSizing: "border-box",
      }}
    >
      ×
    </div>
  );
}

/** Single A4 Portrait OMR Front Page (used for Preview modal and Print window). */
export function OmrSheetTemplate({
  view,
  qrDataUrl,
}: {
  view: OmrSheetView;
  qrDataUrl?: string;
}) {
  const serialDigits = formatSerialDigits(view.serialNumber);
  const subDigits = fitCodeDigits(view.subjectCode, 3);
  const rollDigits = fitCodeDigits(view.roll, 6);
  const regDigits = fitCodeDigits(view.registrationNumber, 10);

  return (
    <div
      lang="bn"
      className="omr-sheet-page"
      style={{
        width: `${OMR_A4_W_MM}mm`,
        height: `${OMR_A4_H_MM}mm`,
        background: "#ffffff",
        color: OMR_INK,
        position: "relative",
        overflow: "hidden",
        boxSizing: "border-box",
        fontFamily: FONT_BN,
      }}
    >
      <div
        style={{
          position: "absolute",
          left: `${OMR_OFFSET_X}px`,
          top: `${OMR_OFFSET_Y}px`,
          width: `${OMR_REF_W}px`,
          height: `${OMR_REF_H}px`,
          transform: `scale(${OMR_UNIFORM_SCALE})`,
          transformOrigin: "top left",
          background: "#ffffff",
        }}
      >
        {/* Outer frame + dotted optical track lines + alignment fiducials */}
        <Box x1={73} y1={92} x2={1200} y2={1572} stroke={OMR_INK} />
        {[100, 110, 168].map((x) => (
          <div
            key={x}
            style={{
              position: "absolute",
              left: `${x}px`,
              top: "93px",
              height: "1478px",
              borderLeft: "1.5px dotted #333333",
            }}
          />
        ))}
        <FiducialX x={137} y={112} />
        <FiducialX x={1173} y={112} />
        <FiducialX x={1173} y={594} />

        {/* 7-digit serial boxes (Section 1) */}
        <SerialBoxes digits={serialDigits} y1={97} y2={120} />

        {/* ── SECTION 1 ─────────────────────────────────────────────────── */}
        <QrBlock x={190} y={108} sz={100} qrDataUrl={qrDataUrl} />
        <Titles cx={683} y={131} view={view} />
        <InfoBoxesRow
          view={view}
          boxes={OMR_SECTION1_INFO_BOXES}
          y1={OMR_SECTION1_INFO_Y1}
          y2={OMR_SECTION1_INFO_Y2}
        />

        {/* Subject code */}
        <Box x1={188} y1={278} x2={278} y2={300} />
        <Label cx={233} cy={289} text="বিষয় কোড" size={15} />
        {[0, 1, 2].map((c) => {
          const cx = 203 + 30 * c;
          const shade = c % 2 === 0;
          const d = subDigits[c]?.trim() || "";
          return (
            <React.Fragment key={c}>
              <Box x1={cx - 15} y1={300} x2={cx + 15} y2={322} fill={shade} />
              {d && <Label cx={cx} cy={311} text={d} size={14} font={FONT_NUM} />}
              <BubbleCol
                cx={cx}
                w={30}
                p={22}
                y0={333}
                from={0}
                to={9}
                shade={shade}
                markedDigit={view.fillBubbles ? d : undefined}
              />
            </React.Fragment>
          );
        })}

        {/* Roll number */}
        <Box x1={298} y1={277} x2={478} y2={300} />
        <Label cx={388} cy={288} text="রোল নম্বর" size={18} />
        {[0, 1, 2, 3, 4, 5].map((c) => {
          const cx = 313 + 30 * c;
          const shade = c % 2 === 0;
          const d = rollDigits[c]?.trim() || "";
          return (
            <React.Fragment key={c}>
              <Box x1={cx - 15} y1={300} x2={cx + 15} y2={322} fill={shade} />
              {d && <Label cx={cx} cy={311} text={d} size={14} font={FONT_NUM} />}
              <BubbleCol
                cx={cx}
                w={30}
                p={22}
                y0={333}
                from={0}
                to={9}
                shade={shade}
                markedDigit={view.fillBubbles ? d : undefined}
              />
            </React.Fragment>
          );
        })}

        {/* Registration no */}
        <Box x1={508} y1={277} x2={808} y2={300} />
        <Label cx={658} cy={288} text="রেজিস্ট্রেশন নং" size={18} />
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => {
          const cx = 523 + 30 * c;
          const shade = c % 2 === 0;
          const d = regDigits[c]?.trim() || "";
          return (
            <React.Fragment key={c}>
              <Box x1={cx - 15} y1={300} x2={cx + 15} y2={322} fill={shade} />
              {d && <Label cx={cx} cy={311} text={d} size={14} font={FONT_NUM} />}
              <BubbleCol
                cx={cx}
                w={30}
                p={22}
                y0={333}
                from={0}
                to={9}
                shade={shade}
                markedDigit={view.fillBubbles ? d : undefined}
              />
            </React.Fragment>
          );
        })}

        {/* Extra answer sheets */}
        <Box x1={845} y1={278} x2={945} y2={344} />
        <Label cx={895} cy={298} text={"অতিরিক্ত\nউত্তরপত্রের সংখ্যা"} size={12} />
        <Box x1={845} y1={322} x2={945} y2={344} />
        <BubbleCol
          cx={860}
          w={30}
          p={22}
          y0={355}
          from={1}
          to={9}
          shade={(i) => i % 2 === 1}
        />

        {/* Candidate name & Invigilator signature */}
        <Box x1={948} y1={278} x2={1180} y2={410} />
        <Label cx={1064} cy={293} text="পরীক্ষার্থীর নাম" size={18} underline />
        {(view.studentName || view.studentMeta) && (
          <div
            style={{
              position: "absolute",
              left: "956px",
              top: "312px",
              width: "216px",
              height: "92px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              overflow: "hidden",
              gap: "4px",
            }}
          >
            {view.studentName && (
              <div
                style={{
                  fontSize: "14px",
                  lineHeight: 1.2,
                  fontWeight: 700,
                  fontFamily: FONT_NUM,
                  color: OMR_INK,
                  wordBreak: "break-word",
                }}
              >
                {view.studentName}
              </div>
            )}
            {view.studentMeta && (
              <div
                style={{
                  fontSize: "11px",
                  lineHeight: 1.25,
                  fontWeight: 400,
                  fontFamily: FONT_NUM,
                  color: OMR_INK,
                  wordBreak: "break-word",
                }}
              >
                {view.studentMeta}
              </div>
            )}
          </div>
        )}

        <Box x1={948} y1={453} x2={1180} y2={545} />
        <Label cx={1064} cy={532} text="ইনভিজিলেটরের স্বাক্ষর ও তারিখ" size={13} underline />

        {/* ── SCISSORS 1 ────────────────────────────────────────────────── */}
        <div
          style={{
            position: "absolute",
            left: "168px",
            top: "569px",
            width: "1012px",
            borderTop: "1.5px dotted #333333",
          }}
        />
        <Label cx={158} cy={568} text="✂" size={22} bold={false} />
        <Label cx={318} cy={598} text="পরীক্ষক/নিরীক্ষক/প্রধান পরীক্ষকের অংশ" size={14} bold={false} />

        {/* ── SECTION 2 ─────────────────────────────────────────────────── */}
        <SerialBoxes digits={serialDigits} y1={582} y2={605} />
        <Titles cx={683} y={597} view={view} />
        <InfoBoxesRow
          view={view}
          boxes={OMR_SECTION2_INFO_BOXES}
          y1={OMR_SECTION2_INFO_Y1}
          y2={OMR_SECTION2_INFO_Y2}
        />

        <Box x1={188} y1={725} x2={278} y2={806} />
        <Label cx={233} cy={763} text="বিষয় কোড" size={19} />
        <BubbleCol cx={233} w={30} p={24} y0={841} from={1} to={4} shade={true} />

        <Box x1={308} y1={725} x2={488} y2={806} />
        <Label cx={398} cy={763} text="পরীক্ষক কোড" size={19} />
        {[0, 1, 2, 3, 4, 5].map((c) => {
          const cx = 323 + 30 * c;
          const shade = c % 2 === 0;
          return (
            <React.Fragment key={c}>
              <Box x1={cx - 15} y1={806} x2={cx + 15} y2={827} fill={shade} />
              <BubbleCol cx={cx} w={30} p={24} y0={839} from={0} to={9} shade={shade} />
            </React.Fragment>
          );
        })}

        <Box x1={518} y1={725} x2={638} y2={806} />
        <Label
          cx={578}
          cy={757}
          text={"উত্তরপত্রের\nক্রমিক নম্বর\n(পরীক্ষক কর্তৃক\nপ্রদত্ত)"}
          size={13}
        />
        {[0, 1, 2].map((c) => {
          const cx = 533 + 30 * c;
          const shade = c % 2 === 0;
          return (
            <React.Fragment key={c}>
              <Box x1={cx - 15} y1={806} x2={cx + 15} y2={827} fill={shade} />
              <BubbleCol cx={cx} w={30} p={24} y0={839} from={0} to={9} shade={shade} />
            </React.Fragment>
          );
        })}

        <Box x1={638} y1={725} x2={728} y2={806} />
        <Label cx={683} cy={765} text={"অতিরিক্ত\nউত্তরপত্রের\nসংখ্যা"} size={14} />
        <Box x1={668} y1={806} x2={698} y2={827} fill />
        <BubbleCol
          cx={683}
          w={30}
          p={24}
          y0={839}
          from={1}
          to={9}
          shade={(i) => i % 2 === 0}
        />

        <Box x1={758} y1={725} x2={848} y2={806} />
        <Label cx={803} cy={765} text="প্রাপ্ত মোট নম্বর" size={13} />
        <Box x1={758} y1={806} x2={848} y2={827} />
        <BubbleCol cx={773} w={30} p={24} y0={839} from={0} to={1} shade={true} />
        <Box x1={758} y1={806} x2={788} y2={827} fill />
        <BubbleCol cx={803} w={30} p={24} y0={839} from={0} to={9} shade={false} />
        <BubbleCol cx={833} w={30} p={24} y0={839} from={0} to={9} shade={true} />
        <Box x1={818} y1={806} x2={848} y2={827} fill />

        <Box x1={878} y1={725} x2={983} y2={806} />
        <Label
          cx={930}
          cy={765}
          text={"প্রধান পরীক্ষক কর্তৃক\nযাচাইয়ের পরে প্রাপ্ত\nনম্বর"}
          size={11.5}
        />
        <BubbleCol cx={898} w={34} p={24} y0={839} from={0} to={1} shade={true} />
        <Box x1={881} y1={806} x2={915} y2={827} fill />
        <BubbleCol cx={932} w={34} p={24} y0={839} from={0} to={9} shade={false} />
        <BubbleCol cx={966} w={34} p={24} y0={839} from={0} to={9} shade={true} />
        <Box x1={949} y1={806} x2={983} y2={827} fill />

        <Box x1={1008} y1={725} x2={1180} y2={828} />
        <Label cx={1088} cy={817} text="পরীক্ষকের স্বাক্ষর" size={13} />

        {[
          { y1: 852, y2: 948, label: "নিরীক্ষকের স্বাক্ষর" },
          { y1: 973, y2: 1070, label: "প্রধান পরীক্ষকের স্বাক্ষর" },
        ].map((item) => (
          <React.Fragment key={item.y1}>
            <Box x1={1008} y1={item.y1} x2={1180} y2={item.y2} />
            <Label cx={1094} cy={item.y2 - 35} text={item.label} size={13} />
            <Box x1={1008} y1={item.y2 - 23} x2={1060} y2={item.y2} />
            <Label cx={1034} cy={item.y2 - 12} text="কোড" size={12} bold={false} />
            {[0, 1, 2, 3].map((i) => (
              <Box
                key={i}
                x1={1060 + i * 30}
                y1={item.y2 - 23}
                x2={1090 + i * 30}
                y2={item.y2}
              />
            ))}
          </React.Fragment>
        ))}

        <QrBlock x={185} y={963} sz={100} qrDataUrl={qrDataUrl} />

        {/* ── SCISSORS 2 ────────────────────────────────────────────────── */}
        <div
          style={{
            position: "absolute",
            left: "168px",
            top: "1089px",
            width: "1012px",
            borderTop: "1.5px dotted #333333",
          }}
        />
        <Label cx={158} cy={1088} text="✂" size={22} bold={false} />

        {/* ── SECTION 3 ─────────────────────────────────────────────────── */}
        <Label cx={308} cy={1122} text="উত্তরপত্রের অংশ" size={14} bold={false} />
        <Titles cx={652} y={1122} view={view} />
        <TimingBox y1={1203} y2={1253} dx={1} my={1240} />
        <QrBlock x={1040} y={1105} sz={100} qrDataUrl={qrDataUrl} />

        {[
          { x1: 188, x2: 278, title: "বিষয় কোড", n: 3, w: 30, sz: 17, prefill: subDigits },
          { x1: 308, x2: 488, title: "পরীক্ষক কোড", n: 6, w: 30, sz: 19 },
          { x1: 518, x2: 638, title: "নিরীক্ষকের\nকোড", n: 4, w: 30, sz: 17 },
          { x1: 668, x2: 788, title: "প্রধান পরীক্ষকের\nকোড", n: 4, w: 30, sz: 14 },
          {
            x1: 818,
            x2: 983,
            title: "উত্তরপত্রের ক্রমিক নম্বর\n(পরীক্ষক কর্তৃক প্রদত্ত)",
            n: 3,
            w: 55,
            sz: 13,
          },
        ].map((b) => (
          <React.Fragment key={b.title}>
            <Box x1={b.x1} y1={1267} x2={b.x2} y2={1351} />
            <Label cx={(b.x1 + b.x2) / 2} cy={1296} text={b.title} size={b.sz} />
            {Array.from({ length: b.n }).map((_, i) => {
              const a = b.x1 + i * b.w;
              const val = b.prefill?.[i]?.trim();
              return (
                <React.Fragment key={i}>
                  <Box x1={a} y1={1328} x2={a + b.w} y2={1351} />
                  {val && (
                    <Label cx={a + b.w / 2} cy={1339.5} text={val} size={14} font={FONT_NUM} />
                  )}
                </React.Fragment>
              );
            })}
          </React.Fragment>
        ))}

        <Box x1={1008} y1={1267} x2={1180} y2={1351} />
        <Label cx={1088} cy={1339} text="পরীক্ষকের স্বাক্ষর" size={13} />
        <Box x1={1008} y1={1365} x2={1180} y2={1445} />
        <Label cx={1094} cy={1433} text="নিরীক্ষকের স্বাক্ষর" size={13} />
        <Box x1={1008} y1={1463} x2={1180} y2={1560} />
        <Label cx={1094} cy={1547} text="প্রধান পরীক্ষকের স্বাক্ষর" size={13} />

        {/* Marks table 1..20 */}
        <Box x1={188} y1={1363} x2={218} y2={1463} />
        <Label cx={203} cy={1413} text="প্রাপ্ত নম্বর" size={14} vertical />
        <Box x1={188} y1={1463} x2={218} y2={1560} />
        <Label cx={203} cy={1512} text="প্রশ্ন নম্বর" size={14} vertical />

        {OMR_BENGALI_QUESTION_NUMS.map((n, i) => {
          const x = 218 + i * 30;
          return (
            <React.Fragment key={n}>
              <Box x1={x} y1={1363} x2={x + 30} y2={1463} />
              <Box x1={x} y1={1463} x2={x + 30} y2={1560} />
              <div
                style={{
                  position: "absolute",
                  left: `${x + 15}px`,
                  top: "1512px",
                  transform: "translate(-50%, -50%) rotate(-90deg)",
                  whiteSpace: "nowrap",
                  textAlign: "center",
                  fontSize: "15px",
                  fontWeight: 700,
                  color: OMR_INK,
                  fontFamily: FONT_BN,
                }}
              >
                {n}
              </div>
            </React.Fragment>
          );
        })}

        <Box x1={818} y1={1363} x2={848} y2={1463} />
        <Box x1={818} y1={1463} x2={848} y2={1560} />
        <Label cx={833} cy={1512} text="প্রাপ্ত মোট" size={14} vertical />

        <Box x1={848} y1={1363} x2={983} y2={1560} />
        <Label
          cx={915}
          cy={1460}
          text={"প্রাপ্ত মোট নম্বর মার্কের অংশের\nঘরে ভুলে বৃত্ত ভরাট করতে হবে"}
          size={13}
          vertical
        />
      </div>
    </div>
  );
}
